#!/usr/bin/env python3
"""Refuse a workflow file that repeats a mapping key.

On 22 Dec a job in .github/workflows/gate.yml carried `runs-on` and `timeout-minutes` twice after an
edit. GitHub rejected the whole file - "Invalid workflow file ... 'runs-on' is already defined" - and
created a run with zero jobs, so main had no CI and no deploy at all for half an hour. Every YAML
parser on the machine reads it happily: PyYAML keeps the last value, and nothing in the repository
looked at the file.

    python3 scripts/check-workflows.py [file ...]     # defaults to .github/workflows/*.yml

Exit 1 with the key and the line when a block repeats a key. A `- ` list item starts its own block,
so two steps may both carry `name:` without complaint.
"""
import sys
import glob
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def check(path):
    problems = []
    # stack of (indent, keys-seen) for the mapping block currently open at that indentation
    stack = []
    block = None
    with open(path, encoding='utf-8') as fh:
        for number, raw in enumerate(fh, start=1):
            line = raw.rstrip('\n')
            stripped = line.strip()
            if not stripped or stripped.startswith('#'):
                continue
            indent = len(line) - len(line.lstrip(' '))
            # A block scalar (`run: |`) holds shell, not YAML: its lines are text, and a `echo "x"`
            # inside it is not a key. Everything indented deeper than the line that opened it is
            # skipped until the indentation comes back.
            if block is not None:
                if indent > block:
                    continue
                block = None
            item = stripped.startswith('- ')
            body = stripped[2:] if item else stripped
            if ':' not in body:
                continue
            key = body.split(':', 1)[0].strip().strip('"\'')
            if not key or key.startswith('{') or key.startswith('['):
                continue
            after = body.split(':', 1)[1].strip()
            if after in ('|', '>', '|-', '>-', '|+', '>+'):
                block = indent
            # A list item opens a fresh block at its own indent; anything at or left of an open
            # block's indent closes that block.
            while stack and (indent < stack[-1][0] or (indent == stack[-1][0] and item)):
                stack.pop()
            if item or not stack or indent > stack[-1][0]:
                stack.append((indent, set()))
            keys = stack[-1][1]
            if key in keys:
                problems.append(f'{path}:{number}: duplicate key "{key}" at indent {indent}')
            keys.add(key)
    return problems


def main(argv):
    files = argv[1:] or sorted(glob.glob(os.path.join(ROOT, '.github', 'workflows', '*.yml'))
                                + glob.glob(os.path.join(ROOT, '.github', 'workflows', '*.yaml')))
    problems = []
    for path in files:
        problems.extend(check(path))
    for p in problems:
        print(p, file=sys.stderr)
    if problems:
        print(f'workflows: {len(problems)} duplicate key(s). GitHub rejects the whole file and runs '
              'zero jobs, so the gate would not exist.', file=sys.stderr)
        return 1
    print(f'workflows: {len(files)} file(s), no duplicate keys')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
