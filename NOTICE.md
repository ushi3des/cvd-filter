# NOTICE — 由来・クレジット・ライセンス

このパッケージは、既存のプロジェクトの成果を一部に使い、新しく書いた部分と組み合わせています。
**再配布する前に、この文書の「要確認」を読んでください。** 私(この文書の作成者)は法律の専門家ではありません。
以下は、確認できた事実の整理です。

## 構成要素と由来

| ファイル | 由来 | ライセンス |
|---|---|---|
| `gnome-shell/extension.js`、`gnome-shell/shaders.js` | George dH 氏の「Colorblind Filters」(https://github.com/G-dH/gnome-colorblind-filters)を改変(GNOME Shell 51 への移植部分、統一フィルター、保存処理、45〜50 対応を追加) | GPL-3.0(元のファイルのヘッダーに記載) |
| `gnome-shell-new/cvd-filter@local/*` | **新規の GNOME 拡張。** 元の拡張のコードを使っていない(下記) | GPL-2.0-or-later |
| `cinnamon/applet.js`、`cinnamon/Shaders.js`、`cinnamon/settings-schema.json` | rcalixte 氏の「Color-blind Filters」アプレット(cinnamon-spices-applets)を改変。このアプレットは G-dH 氏の拡張から派生している | **要確認**(下記) |
| `cinnamon-new/cvd-filter@local/*` | **新規のアプレット。** 元のアプレットのコードを使っていない(下記) | GPL-2.0-or-later |
| `core/`、`kde/`、`install.py`、`tools/`、`tests/`、`docs/` | このパッケージの作成者による新規のコード | GPL-2.0-or-later |
| `gnome-shell*/…/cvd-core.js`、`cinnamon*/…/CvdCore.js` | `core/cvd-core.js` の複製(`tools/sync_core.py` で生成) | GPL-2.0-or-later |

ライセンスの本文は `LICENSES/`(`GPL-2.0-or-later.txt`、`GPL-3.0-only.txt`)にあります。ルートの `LICENSE` は GPL-3.0 の本文で、
GPL-3.0 の派生部分(GNOME 拡張)に対応します。新しく書いたファイルには `SPDX-License-Identifier` を付けています。
元のファイルが持っていた著作権・ライセンスの表記は、そのまま残してください。

GPL-2.0-or-later のコード(`cvd-core.js` など)は、GPL-3.0 の GNOME 拡張に組み込んで配布できます。その場合、組み合わせた
拡張全体は GPL-3.0 の条件になります。

Copyright (C) 2026 ushi3des (https://github.com/ushi3des)(このパッケージで新しく書いた部分)

## AI の利用について

このパッケージで新しく書いた部分は、AI(Anthropic の Claude)を使って作成しました。役割は次のとおりです。

- 計画、最終確認(実機での動作確認を含む): 作者(ushi3des)
- 設計、検証(自動テスト)、コーディング: AI(Claude)

AI が書いたコードは、作者が実機で動かして確認し、公開の責任は作者が負います。

## 配布について

このパッケージは、公式の配布サイト(GNOME の拡張機能サイト extensions.gnome.org、Cinnamon Spices、KDE Store など)には登録していません。
GitHub(https://github.com/ushi3des/cvd-filter)から取得して、`install.py` で手動でインストールする形式です。

- extensions.gnome.org は、AI で作ったコードを受け付けない方針(レビューガイドライン「Extensions must not be AI-generated」)のため、
  登録しません。
- Cinnamon Spices、KDE Store などは、AI に関する規約を確認していません。登録する場合は、先にそれぞれの規約を確認してください。

## 新規の拡張・アプレット(`gnome-shell-new`、`cinnamon-new`)について

- Cinnamon の applet / xlet-settings のドキュメントと、自分の設計から書きました。構成(状態 → 共通コア → エフェクト)、名前、
  メニューの構成、設定のキー名は、元のアプレットとは別に決めています。元のアプレットのフィルター(G-dH 氏の方式)は含みません。
- ただし、この作業の途中で元のアプレットのコードを詳しく読んでいます。**完全な「クリーンルーム」ではありません。**
  Cinnamon の API の使い方(`Main.uiGroup` へのエフェクトの追加、`set_shader_source`、`bindProperty` など)は、
  どのアプレットでも同じ形になりますが、似ていないかは、公開前に確認してください。
- GNOME 拡張の画面への付け方(`Main.uiGroup` の `Clutter.Clone` にエフェクトを付ける)は、GNOME の開発側が求める作法です。
  同じ方式を使うため、元の拡張と似た構造になりますが、コードは別に書いています。
- UUID `cvd-filter@local` は仮の名前です。公開するときは、`cvd-filter@<GitHub のユーザー名>` のように変えてください
  (フォルダ名、`metadata.json` の `uuid`、GNOME 拡張ではスキーマの ID と合わせます)。

## 要確認: 派生した Cinnamon アプレット(`cinnamon/`)のライセンス

- Cinnamon Spices の配布ページには、このアプレットが G-dH 氏の GNOME Shell 拡張から**部分的に流用された**と書かれています。
  G-dH 氏の拡張は GPL-3.0 です。
- アプレットのファイル自体には、ライセンスの表記がありません。Cinnamon Spices のリポジトリ全体のライセンスは GPL-2.0 と表示されている、という
  情報もあります(二次情報で、未確認)。
- GPL-2.0 のみ(or-later なし)のコードと、GPL-3.0 のコードを混ぜた結果をそのまま配布できるかは、元の作者が決めることで、
  ここでは判断できません。

**広く再配布するなら**、`cinnamon/`(派生版)は、元の作者(rcalixte 氏、G-dH 氏)に確認するか、公式の配布(Cinnamon Spices)に
合わせてください。この問題を避けるために、新規アプレット(`cinnamon-new`)を用意しています。自分で使う・改変することは、
GPL のもとで認められます。

## GNOME 拡張(`gnome-shell/`、派生版)について

派生版は、元と同じ GPL-3.0 で配布する形です。extensions.gnome.org は、提出された拡張を GPL-2.0-or-later と互換の条件で
配布することを求めるという趣旨の運用をしています(審査ガイドライン。GPL-3.0 のみの拡張の扱いは議論があります)。
そこへ出す場合は、新規に書いた版(`gnome-shell-new`、GPL-2.0-or-later)を使うのが無難です。

## アルゴリズム・数値の出典

- 色覚のシミュレーション行列: Machado, Oliveira, Fernandes, "A Physiologically-based Model for Simulation of Color Vision
  Deficiency", IEEE Transactions on Visualization and Computer Graphics, 2009(重症度 1.0 の値。中間の強度は単位行列との線形補間)。
- 従来方式(v1)の誤差再配分: Daltonize(Fidaner らの方式)。
- sRGB の原色行列、Bradford の色順応行列、CIE Lab: 標準の値。
- 明度を保つ補正の考え方は、既存の研究(例: Ebelin ら、Eurographics 2023、Huang ら 2007)に先行例があります。このパッケージの
  「軸移し替え」は、その単純な線形版で、学術的な新規性を主張するものではありません。同名の特許出願の公開資料もあるため、
  商用で使う場合は確認してください(`docs/DESIGN.md`)。
- 彩度の自動補償、強度カーブ: このパッケージで設計した実用上の調整です。

## 使っていないもの

KDE の KWin などのソースコードは、このパッケージに含まれていません。KDE 用ツールは、`kscreen-doctor` を外部コマンドとして
呼び出すだけです。
