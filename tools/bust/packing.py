"""Compact storage for triangle meshes.

The mesh is walked triangle by triangle across shared edges. For every edge the file says whether a triangle follows,
and whether its third corner is new or already known. A new corner is predicted by completing the parallelogram of the
triangle before it, so only small corrections have to be stored. `src/stage/bust/unpack.js` does the same walk.
"""

import base64

import numpy as np


def zigzag(values):
    values = np.asarray(values, np.int64)
    return np.where(values >= 0, values * 2, -values * 2 - 1)


def varint(values):
    out = bytearray()
    for v in map(int, np.ravel(values)):
        while v > 127:
            out.append((v & 127) | 128)
            v >>= 7
        out.append(v)
    return bytes(out)


def walk(triangles):
    """The order in which the vertices appear, the symbols that describe the way, and what each new vertex leans on."""
    triangles = [tuple(map(int, t)) for t in triangles]
    across = {}
    for index, (a, b, c) in enumerate(triangles):
        for edge, tip in (((a, b), c), ((b, c), a), ((c, a), b)):
            across[edge] = (index, tip)
    done = [False] * len(triangles)
    number = {}
    order, symbols, steps = [], [], []
    left = len(triangles)

    def visit(vertex, parents):
        """Number of a vertex, and the symbol that tells the reader about it."""
        if vertex not in number:
            number[vertex] = len(order)
            order.append(vertex)
            steps.append(parents)
            return 1
        return len(order) - number[vertex] + 1

    seeds = sorted(range(len(triangles)), key=lambda i: triangles[i])
    for seed in seeds:
        if done[seed]:
            continue
        a, b, c = triangles[seed]
        symbols += [visit(a, None), visit(b, (a, a, a)), visit(c, (a, b, b))]
        done[seed] = True
        left -= 1
        queue = [(b, a, c), (c, b, a), (a, c, b)]
        head = 0
        while head < len(queue):
            p, q, opposite = queue[head]  # the neighbour would contain the edge p -> q
            head += 1
            found = across.get((p, q))
            if found is None or done[found[0]]:
                symbols.append(0)
                continue
            index, tip = found
            done[index] = True
            left -= 1
            symbols.append(visit(tip, (p, q, opposite)))
            queue += [(p, tip, q), (tip, q, p)]
        # The reader stops a component when its queue is empty.
    assert left == 0
    return order, symbols, steps


def pack(triangles, predicted, averaged):
    """Columns of whole numbers per vertex: `predicted` with the parallelogram, `averaged` against the shared edge."""
    order, symbols, steps = walk(triangles)
    streams = [varint(symbols)]
    for table, parallelogram in ((predicted, True), (averaged, False)):
        for column in np.asarray(table).T:
            column = column.astype(np.int64)
            rest = []
            for vertex, parents in zip(order, steps):
                if parents is None:
                    guess = 0
                elif parallelogram:
                    p, q, o = parents
                    guess = column[p] + column[q] - column[o]
                else:
                    p, q, _ = parents
                    guess = (column[p] + column[q]) >> 1
                rest.append(column[vertex] - guess)
            streams.append(varint(zigzag(rest)))
    mesh = {
        "vertices": len(order),
        "triangles": len(triangles),
        "streams": [base64.b64encode(s).decode() for s in streams],
    }
    return mesh, np.array(order)
