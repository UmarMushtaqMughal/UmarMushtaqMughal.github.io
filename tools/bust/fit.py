"""Fits pose, identity and expression of the head model to the landmarks."""

import numpy as np

from common import FOCAL, STEPS, Head, preview, project, rodrigues, save

IDENTITY, EXPRESSION = 173, 383  # how many coefficients of the model are used
HUBER = 2.5  # beyond this many standard deviations a landmark counts less


class Fitter:
    """The head model at a few chosen vertices, with exact derivatives for the linear parts."""

    def __init__(self, head, indices):
        self.head = head
        self.template = head.template[indices]
        self.basis = np.concatenate([head.identity[:IDENTITY, indices], head.expression[:, indices]])
        self.joint_basis = np.concatenate([head.joint_identity[:IDENTITY], np.zeros((EXPRESSION, 4, 3))])
        self.weights = head.weights[:, indices]
        self.correctives = head.correctives.reshape(36, -1, 3)[:, indices]

    def evaluate(self, coefficients, rotations, translation):
        """Positions of the vertices, and how they change with every coefficient."""
        head = self.head
        shape = self.template + np.tensordot(coefficients, self.basis, 1)
        joints = head.joints + np.tensordot(coefficients, self.joint_basis, 1)
        matrices = [rodrigues(r) for r in rotations]
        shape = shape + np.tensordot(np.concatenate([(m - np.eye(3)).ravel() for m in matrices]), self.correctives, 1)
        turn, place, place_slope = [None] * 4, [None] * 4, [None] * 4
        for j in range(4):
            parent = head.parents[j]
            if parent < 0:
                turn[j], place[j], place_slope[j] = matrices[j], joints[j], self.joint_basis[:, j]
            else:
                step = self.joint_basis[:, j] - self.joint_basis[:, parent]
                turn[j] = turn[parent] @ matrices[j]
                place[j] = place[parent] + turn[parent] @ (joints[j] - joints[parent])
                place_slope[j] = place_slope[parent] + step @ turn[parent].T
        out, slope = np.zeros_like(shape), np.zeros_like(self.basis)
        for j in range(4):
            weight = self.weights[j][:, None]
            if not weight.any():
                continue
            out += weight * ((shape - joints[j]) @ turn[j].T + place[j])
            slope += weight[None] * (
                (self.basis - self.joint_basis[:, j][:, None]) @ turn[j].T + place_slope[j][:, None]
            )
        return out + translation, slope


def project_slope(points, focal):
    """How a pixel moves with its point, shape (n, 2, 3)."""
    depth = -points[:, 2]
    out = np.zeros((len(points), 2, 3))
    out[:, 0, 0] = focal / depth
    out[:, 0, 2] = focal * points[:, 0] / depth**2
    out[:, 1, 1] = -focal / depth
    out[:, 1, 2] = -focal * points[:, 1] / depth**2
    return out


def solve(head, target, sigma, indices, focal, rounds=40):
    """Damped Gauss-Newton. The pose is the turn of the neck, the turn of the head and the position."""
    fit = Fitter(head, indices)
    weight = 1.0 / np.maximum(sigma, 1.0)
    pose = np.zeros(9)
    pose[6:9] = [0, -0.27, -focal * 0.23 / 360]
    shape = np.zeros(IDENTITY + EXPRESSION)
    pose_prior = np.array([0, 0, 0, 25.0, 25.0, 25.0, 0, 0, 0])
    shape_prior = np.concatenate([np.full(IDENTITY, 1.0), np.full(EXPRESSION, 2.2)])
    prior = np.concatenate([pose_prior, shape_prior])

    def state(pose, shape):
        return fit.evaluate(shape, [pose[0:3], pose[3:6], np.zeros(3), np.zeros(3)], pose[6:9])

    def cost_of(points, pose, shape):
        rest = (project(points, focal) - target) * weight[:, None]
        norm = np.linalg.norm(rest, axis=1)
        trust = np.sqrt(np.minimum(1.0, HUBER / np.maximum(norm, 1e-9)))
        data = np.where(norm < HUBER, norm**2, 2 * HUBER * norm - HUBER**2).sum()
        return data + ((pose_prior * pose) ** 2).sum() + ((shape_prior * shape) ** 2).sum(), rest, trust

    damping = 1e-3
    points, slope = state(pose, shape)
    cost, rest, trust = cost_of(points, pose, shape)
    for _ in range(rounds):
        camera = project_slope(points, focal) * (weight * trust)[:, None, None]
        by_pose = np.empty((len(target) * 2, 9))
        for k in range(9):
            moved = pose.copy()
            moved[k] += 1e-5
            by_pose[:, k] = np.einsum("nij,nj->ni", camera, (state(moved, shape)[0] - points) / 1e-5).ravel()
        by_shape = np.einsum("nij,knj->nik", camera, slope).reshape(-1, len(shape))
        jacobian = np.concatenate([by_pose, by_shape], 1)
        normal = jacobian.T @ jacobian + np.diag(prior**2)
        gradient = jacobian.T @ (rest * trust[:, None]).ravel() + prior**2 * np.concatenate([pose, shape])
        done = True
        for _ in range(8):
            change = np.linalg.solve(normal + damping * np.diag(np.diag(normal) + 1e-9), -gradient)
            new_pose, new_shape = pose + change[:9], shape + change[9:]
            new_points, new_slope = state(new_pose, new_shape)
            new_cost, new_rest, new_trust = cost_of(new_points, new_pose, new_shape)
            if new_cost < cost:
                done = cost - new_cost < 1e-4 * cost
                pose, shape, points, slope = new_pose, new_shape, new_points, new_slope
                cost, rest, trust = new_cost, new_rest, new_trust
                damping = max(damping * 0.3, 1e-8)
                break
            damping *= 6
        if done:
            break
    return pose, shape, np.linalg.norm(project(points, focal) - target, axis=1)


if __name__ == "__main__":
    data = np.load(STEPS / "landmarks.npz")
    head = Head()
    face = slice(0, 663)  # the rest of the landmarks lies on the body
    pose, shape, error = solve(head, data["points"][face], data["sigma"][face], data["indices"][face], FOCAL)
    print(f"distance to the landmarks: median {np.median(error):.2f} px, 90 % below {np.quantile(error, 0.9):.2f} px")
    whole = Fitter(head, np.arange(len(head.template)))
    vertices, _ = whole.evaluate(shape, [pose[:3], pose[3:6], np.zeros(3), np.zeros(3)], pose[6:9])
    np.savez(STEPS / "first.npz", pose=pose, shape=shape, vertices=vertices)
    centred = vertices - vertices[head.groups["skin"] > 0.5].mean(0)
    save(
        "fitted.png",
        preview(centred, head.triangles, [(0, 0), (-35, 0), (35, 0), (90, 0)], centre=(0, 0.02, 0), span=0.4),
    )
