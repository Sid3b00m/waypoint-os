#!/usr/bin/env python3
"""Fail if any item in collections/survival-library.json lacks license metadata."""
import json, re, sys
from collections import Counter

d = json.load(open('collections/survival-library.json'))
items = d['items']
errors = []
for i in items:
    for f in ('id', 'title', 'license', 'license_evidence', 'source_url', 'sha256', 'path'):
        if not i.get(f):
            errors.append(f"{i.get('id', '?')}: missing {f}")
    if i.get('source_url') and not i['source_url'].startswith('https://'):
        errors.append(f"{i['id']}: source_url is not https")
    if i.get('sha256') and not re.fullmatch(r'[0-9a-f]{64}', i['sha256']):
        errors.append(f"{i['id']}: sha256 is not 64 hex chars")
dups = [k for k, v in Counter(i['id'] for i in items).items() if v > 1]
errors += [f"duplicate id {k}" for k in dups]
if len(items) != d['item_count']:
    errors.append(f"item_count {d['item_count']} != {len(items)} items")
if sum(i['size_bytes'] for i in items) != d['total_size_bytes']:
    errors.append('total_size_bytes does not match item sizes')
for e in errors:
    print('ERROR', e)
print(f"Checked {len(items)} items, {len(errors)} problems")
sys.exit(1 if errors else 0)
