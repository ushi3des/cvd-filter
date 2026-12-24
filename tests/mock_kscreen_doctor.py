#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# 実機(KDE Plasma 6)の挙動を再現する模擬 kscreen-doctor。
#  - iccprofile.<パス> はパスだけ設定し、colorProfileSource は変えない(実機の出力で確認した挙動)
#  - MOCK_QUIRK=first_only: 複数引数のとき最初の引数しか処理しない
import json, os, sys
SF = os.environ['MOCK_STATE']
st = json.load(open(SF))
args = sys.argv[1:]
if args == ['-o']:
    for i, (n, o) in enumerate(st.items(), 1):
        print(f"Output: {i} {n} 0055fd7a-ac5a-405d-a3d3-8fd7df10067{i}")
        print("\tenabled" if o['enabled'] else "\tdisabled")
        print("\tconnected\n\tpriority %d\n\tHDMI\n\tScale: 1" % i)
        print("\tICC profile: " + (o['icc'] or 'none'))
        print("\tColor profile source: " + o['source'])
        print("\tBrightness control: supported, set to 20% and dimming to 100%")
    sys.exit(0)
if os.environ.get('MOCK_QUIRK') == 'first_only':
    args = args[:1]
for a in args:
    parts = a.split('.', 2)
    if len(parts) < 3 or parts[0] != 'output':
        print("Unknown argument: " + a); continue
    rest = parts[1] + '.' + parts[2]
    # 画面名は '.' を含まない前提
    name, _, tail = a[len('output.'):].partition('.')
    if name not in st:
        print(f"Output with name or uuid {name} not found."); continue
    if tail.startswith('iccprofile.'):
        st[name]['icc'] = tail[len('iccprofile.'):]
    elif tail.startswith('colorProfileSource.'):
        st[name]['source'] = tail[len('colorProfileSource.'):]
json.dump(st, open(SF, 'w'))
