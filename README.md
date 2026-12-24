# cvd-filter — 色覚補正を GNOME・Cinnamon・KDE で同じ計算にそろえる

画面全体に色覚補正(1型・2型・3型)をかけるフィルターです(名前の CVD は Color Vision Deficiency、色覚異常の略です)。GNOME Shell 拡張「Colorblind Filters」と
Cinnamon アプレット「Color-blind Filters」に**共通の補正コア**を組み込み、KDE Plasma には同じ計算の **ICC プロファイル**を
`kscreen-doctor` で適用します。環境ごとにバラバラだった補正の強さ・彩度の方向を、1つの計算にそろえるのが目的です。

バージョン 0.3.0

> **ライセンスについて**: GitHub のサイドバーには「GPL-3.0」と表示されますが、これはルートの `LICENSE`(GPL-3.0 の全文)を読み取った表示で、
> **パッケージ全体が GPL-3.0 という意味ではありません**。新しく書いたコードは **GPL-2.0-or-later**、元の GNOME 拡張を改変した
> `gnome-shell/` だけが **GPL-3.0** です。内訳は、下の「[ライセンスと謝辞](#ライセンスと謝辞)」と `NOTICE.md` を読んでください。
> 各ファイルの先頭にも `SPDX-License-Identifier` があります。

## 特長

- **明度を変えない補正**: 見えなくなる差を、明度ゼロの色軸(青‑黄など)へ移します。色が暗く潰れにくく、階調が残ります。
- **彩度の自動補償**: 補正で全体が淡くなる分を、強度ごとに補います。彩度スライダーの中央が標準です。
- **範囲外の圧縮**(GNOME・Cinnamon): はみ出した色をクリップせず、輝度を保って寄せます。
- **シミュレーション**: 1型・2型・3型の見え方の確認用。
- 強度・彩度スライダーの位置は、再起動しても保存されます。

## 対応環境

| 環境 | 方式 | 状態 |
|---|---|---|
| GNOME Shell 51 | 拡張に共通コアを統合 | 実機で確認済み |
| GNOME Shell 45–50 | 同上(旧APIに自動で切り替え) | **未確認**(模擬での確認のみ) |
| GNOME Shell 45–51(**新規拡張「CVD Filter」**) | 共通コアだけで書き直した新しい拡張。元の拡張は不要 | **未確認**(GNOME Shell の部品を模擬したテストのみ。実機での確認をお願いします) |
| Cinnamon 5.4+ (Wayland) | アプレットに共通コアを統合 | 実機で確認済み |
| Cinnamon (X11) | 同上 | **未確認**(同じ仕組みのため動く見込み) |
| Cinnamon 5.4+(**新規アプレット「CVD Filter」**) | 共通コアだけで書き直した新しいアプレット。元のアプレットは不要 | **未確認**(Cinnamon の部品を模擬したテストのみ。実機での確認をお願いします) |
| KDE Plasma 6 (Wayland) | ICC プロファイル + `kscreen-doctor` | 実機で確認済み(GNOME と同じ色合い) |
| KDE Plasma 6 の GUI(`cvd_kde_gui.py`) | 上のツールを操作する Qt の画面 | **未確認**(画面を出さない模擬環境でのテストのみ。実機での確認をお願いします) |
| GNOME 3.36–44、COSMIC、Hyprland | — | 未対応 |

「実機で確認済み」は作者の環境での確認です。「未確認」の環境で試された方は、結果を知らせてもらえると助かります。

## インストール

**配布について**: このパッケージは、公式の配布サイト(GNOME の拡張機能サイト extensions.gnome.org、Cinnamon Spices、KDE Store など)には
**登録していません**。GitHub(https://github.com/ushi3des/cvd-filter)から取得して、下の `install.py` で**手動でインストールする形式**です。GNOME の拡張機能サイトは、AI で作ったコードを
受け付けない方針なので、登録しません(新しく書いた部分は AI を使って作成しています。詳しくは `NOTICE.md`)。ほかの配布サイトは、
AI に関する規約を確認していないため、登録していません。

GNOME と Cinnamon は、**元の拡張・アプレットを先に入れておき**、その一部のファイルを置き換える形です(元のファイルは
`*.orig` として残ります)。Python 3 が必要です。

```
python3 install.py gnome      # GNOME Shell 拡張(「Colorblind Filters」を先に入れておく)
python3 install.py cinnamon   # Cinnamon アプレット(「Color-blind Filters」を先に入れておく)
python3 install.py gnome-new      # 新規の GNOME Shell 拡張「CVD Filter」(元の拡張は不要)
python3 install.py cinnamon-new   # 新規の Cinnamon アプレット「CVD Filter」(元のアプレットは不要)
python3 install.py kde        # KDE 用ツール(コマンド版と GUI)を ~/.local/bin に入れる
```

- `--dry-run` で、何も書かずにやることだけ表示します。
- `--restore` で元に戻します(GNOME・Cinnamon はバックアップから復元、`gnome-new`・`cinnamon-new`・KDE は入れたものを削除。KDE はランチャーの項目も消えます)。
- 入れ先が標準の場所と違う場合は `--dir PATH` で指定します。
- 入れたあとは、拡張・アプレットを読み込み直してください(GNOME・Cinnamon の Wayland はログアウト → ログイン、X11 は `Alt+F2` → `r`)。

GNOME 拡張は `metadata.json` の `shell-version` に 45〜51 が加わります。

## 使い方

### GNOME Shell

パネルのアイコンのメニュー →「Unified Matrix (experimental)」を開きます。

- **Protanopia / Deuteranopia / Tritanopia Correction**: 新しい補正(推奨)。`(v1)` が付いたものは従来方式です。
- **Simulation**: 見え方の確認用。**Test: R/G swap** などは、動作確認用です。
- **強度スライダー**: 60% 付近から調整するとよいです。
- **彩度スライダー**: 中央が標準です。環境(モニターのプロファイルなど)によって、見え方が違うことがあります。
- パネルアイコンの操作: 左クリックでオン・オフ、中クリックで高コントラスト、右クリックでメニュー、スクロールでフィルターの切り替え。

### Cinnamon

アプレットの設定 → Category「Color Blindness - Corrections」→「Unified Deuteranopia Correction」など。
強度の既定は 99% なので、**60% 付近から**調整してください。彩度は 50〜150%(100% が標準)です。

### GNOME Shell(新規拡張「CVD Filter」)

`python3 install.py gnome-new`(スキーマのコンパイルも行います)のあと、ログアウト → ログインして、
`gnome-extensions enable cvd-filter@local`(「拡張機能」アプリからでも)。パネルにアイコンが出ます。
メニューの構成と使い方は、下の Cinnamon の新規アプレットと同じです(上が本設定、区切り線の下がプレビュー)。

- 設定は GSettings(`org.gnome.shell.extensions.cvd-filter`)に保存されます。`gsettings` や dconf-editor からも変えられ、メニューに反映されます。
- 画面への付け方は、`Main.uiGroup` の `Clutter.Clone` にエフェクトを付ける方式です(GNOME の開発側が求める作法)。
  **画面拡大(拡大鏡)には、フィルターがかかりません。**
- 元の拡張のフィルター(反転、チャンネルミキサーなど)や、パネルアイコンの中クリック・スクロールの操作は含みません。

### Cinnamon(新規アプレット「CVD Filter」)

`python3 install.py cinnamon-new` のあと、Cinnamon を読み込み直し、「システム設定 → アプレット」で「CVD Filter」をパネルに追加します
(同時に使えるのは1つ)。パネルのアイコンをクリックすると、メニューが開きます。

メニューは、上が**本設定**、区切り線の下が**プレビュー**です。

- **Filter**: オン・オフ。オフのときは、アイコンが薄くなります。
- **種類**: プロタノピア(赤)、デューテラノピア(緑)、トリタノピア(青)。
- **Strength / Saturation**: 補正の強度(60% 付近から)と、彩度(100% が標準)。スライダーを止めて 0.3 秒後に保存されます。
- **Preview**: 「Simulate this color vision」をオンにすると、補正の代わりに、その色覚での見え方を表示します。
  見え方の度合いは、プレビュー専用の **Severity** スライダーで決めます(オンのときだけ表示)。プレビュー中は、上の強度と彩度が
  無効(灰色)になり、補正が画面に出ていないことが分かります。

設定画面からも、同じ項目を変えられます。元のアプレットのフィルター(反転、チャンネルミキサーなど)は含みません。

### KDE Plasma 6

Wayland のセッションで使います(`echo $XDG_SESSION_TYPE` が `wayland`)。

```
cvd_kde.py on --type deutan --strength 0.6     # 補正を有効にする(初回は --type が必要)
cvd_kde.py on --strength 0.55 --sat 1.1        # 強度・彩度を変えて再適用
cvd_kde.py adjust --strength-delta 0.05        # 強度を +0.05(ショートカットキーに割り当てられます)
cvd_kde.py off                                 # 適用前の設定に戻す
cvd_kde.py status                              # 状態を見る
cvd_kde.py on --type deutan --dry-run          # コマンドだけ表示する
```

スライダーの代わりに、「システム設定 → ショートカット → カスタムショートカット」へ `adjust --strength-delta 0.05` と
`-0.05` を登録すると、キーで強度を変えられます。

#### GUI

```
python3 install.py kde
```

のあと、アプリケーションランチャーに「CVD Filter」が出ます(`python3 ~/.local/bin/cvd_kde_gui.py` でも起動できます)。

- 型・強度・彩度を選び、「補正を有効にする」をオンにすると、画面全体に補正が出ます。有効なあいだは、スライダーを止めて約0.3秒後に
  自動で再適用します。オフにすると、適用前のカラープロファイル設定に戻ります。
- 対象の画面は、既定では有効な全画面です。1つだけに絞ることもできます。
- ウィンドウを閉じても、補正は有効のままです(オフにするまで残ります)。
- 処理は `cvd_kde.py` をそのまま使い、状態ファイルも共有します。コマンドで有効にした補正を、GUI から調整・解除できます。
- **PySide6 か PyQt6 が必要です**(`pip install --user PySide6-Essentials`、またはディストリビューションの `python3-pyside6` /
  `pyside6` / `python3-pyqt6`)。無くても、コマンド版は使えます。

最初に、`python3 cvd_icc.py gen --preset swap-rg -o swap-rg.icc` を GUI(システム設定 → ディスプレイとモニター →
カラープロファイル)で適用すると、画面全体の赤と緑が入れ替わります。変わらなければ、この方式が効かない環境です
(確認後は `kscreen-doctor output.<名前>.colorProfileSource.sRGB` で戻せます)。

## 既知の制限

- **ICC(KDE)は範囲外の色をクリップ**します。GNOME・Cinnamon の「圧縮」とは、飽和した色(赤など)で結果が少し違います
  (詳しくは `docs/DESIGN.md`)。
- **環境ごとに、スライダーの最適な位置が変わります。** モニターのプロファイルや色管理が環境で違うためです。
- GNOME 51 では、このパッケージが入れた拡張が必要です。元の拡張の公式版は、確認した時点で 50 までの対応でした。
- シミュレーション 100% の行列は特異なため、ICC(KDE)では使えません。

## テスト

```
python3 tests/run_all.py
```

Node.js(18 以上)と Python 3 が必要です。`glslangValidator` があれば、シェーダーの文法も検査します。PySide6 か PyQt6 があれば、KDE の GUI(画面を出さずに)もテストします。
`pip install pillow` すると、`cvd_icc.py verify` が lcms2 で行列を突き合わせます。

## トラブルシューティング

- **GNOME で拡張が読み込まれない**: ログアウト → ログイン。`journalctl -f -o cat /usr/bin/gnome-shell` でエラーを確認。
- **Cinnamon で動かない**: `Alt+F2` → `lg`(Looking Glass)でエラーを確認。`CvdCore.js` が置かれているか確認。
- **KDE の GUI が起動しない**: `python3 ~/.local/bin/cvd_kde_gui.py` をターミナルで実行して、メッセージを見る(PySide6 / PyQt6 が無い、など)。
- **KDE で変わらない**: `kscreen-doctor -o` の「ICC profile」と「Color profile source」(`ICC` になっているか)を確認。
  パスだけを設定してもプロファイルは有効になりません。`cvd_kde.py` は両方を設定して、読み戻して確認します。
- **スライダーが再起動で戻る(GNOME)**: 彩度は `~/.config/colorblind-filters/cvd.json` に保存されます。

## ファイル構成

```
core/cvd-core.js       共通コア(原本)
gnome-shell/           GNOME 拡張(extension.js, shaders.js, cvd-core.js)
gnome-shell-new/       新規の GNOME Shell 拡張「CVD Filter」(cvd-filter@local/ が1つの拡張)
cinnamon/              Cinnamon アプレット(元のアプレットを改変したもの)
cinnamon-new/          新規の Cinnamon アプレット「CVD Filter」(cvd-filter@local/ が1つのアプレット)
kde/                   KDE 用(cvd_kde.py, cvd_icc.py, cvd_kde_gui.py)
tools/                 sync_core.py(コアの複製を生成), eval_axis.mjs(補正方式の評価)
LICENSES/              ライセンスの本文(GPL-2.0-or-later、GPL-3.0-only)
tests/                 テスト一式(run_all.py)
docs/DESIGN.md         設計メモ
```

`core/cvd-core.js` を直したら、`python3 tools/sync_core.py` で、各環境用の複製(`gnome-shell/`、`gnome-shell-new/`、`cinnamon/`、`cinnamon-new/`)を更新します。

## ライセンスと謝辞

- 新しく書いたコード(共通コア、KDE 用ツール、**新規の GNOME 拡張と Cinnamon アプレット**、インストーラー、テスト)は **GPL-2.0-or-later** です。
- GNOME 拡張の派生版(`gnome-shell/`、元の拡張を改変した版)は、元と同じ **GPL-3.0** です。
- 元のアプレットを改変した `cinnamon/` は、元のライセンスの確認が必要です(`NOTICE.md`)。新規アプレット(`cinnamon-new`)は、その問題を避けるためのものです。

ライセンスの本文は `LICENSES/` にあります。由来・クレジット、確認が必要な点は **`NOTICE.md`** を読んでください。
元になった、George dH 氏の Colorblind Filters(GNOME Shell 拡張)と、rcalixte 氏の Color-blind Filters(Cinnamon アプレット)に
感謝します。

このパッケージで新しく書いた部分は、AI(Anthropic の Claude)を使って作成しました。計画と最終確認(実機での動作確認を含む)は作者が、
設計・検証(自動テスト)・コーディングは AI が行いました。詳しくは `NOTICE.md` を読んでください。

---

## English summary

cvd-filter puts one shared colour-vision-deficiency correction core into the Colorblind Filters GNOME Shell extension
(45–51), the Color-blind Filters Cinnamon applet, and a KDE Plasma 6 tool that applies the same correction as an ICC output
profile through `kscreen-doctor`. The correction preserves luminance (it moves the information a viewer cannot see onto a
zero-luminance colour axis), compensates saturation automatically, and compresses out-of-gamut colours instead of clipping
them. Verified on real hardware: GNOME 51, Cinnamon (Wayland), KDE Plasma 6 (Wayland). Untested: GNOME 45–50, Cinnamon on
X11. Install the original extension/applet first, then run `python3 install.py gnome|cinnamon|kde`
(`--dry-run`, `--restore` available). New code is GPL-2.0-or-later, the GNOME extension (a modified version of the original) stays GPL-3.0; see `NOTICE.md` for credits and licensing notes. New, independent versions of the GNOME Shell extension (`gnome-shell-new`) and of the Cinnamon applet (`cinnamon-new`) are included; the GNOME one has only been tested against a simulation of GNOME Shell so far.

The newly written parts of this package were made with AI (Anthropic's Claude): planning and final review (including testing on real hardware) by the author, design, verification (automated tests) and coding by the AI. See `NOTICE.md`.

Distribution: this package is **not** registered on any official extension site (extensions.gnome.org, Cinnamon Spices, KDE Store, etc.). Get it from GitHub and install it manually with `install.py`. extensions.gnome.org does not accept AI-generated code, so it will not be submitted there; the other sites' policies on AI-generated code have not been checked.

License: GitHub's sidebar shows "GPL-3.0" because the root `LICENSE` is the GPL-3.0 text; the package as a whole is not simply GPL-3.0. Newly written code is GPL-2.0-or-later; only `gnome-shell/` (a modified version of the original GNOME extension) is GPL-3.0. See `NOTICE.md` and the `SPDX-License-Identifier` headers.
