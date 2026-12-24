# CVD Filter (GNOME Shell extension)

A GNOME Shell extension (45 - 51) that applies a color vision deficiency filter to the whole screen.

- **Correction** for protan / deutan / tritan color vision: the part of the picture a viewer cannot tell apart is moved onto a
  colour axis that does not change brightness, so gradations stay visible. Saturation is compensated automatically.
- **Preview**: below the settings in the panel menu, switch on "Simulate this color vision" to see the picture the way that color
  vision sees it (with its own **Severity** slider). While previewing, the correction sliders are dimmed.
- **Strength** and **Saturation** sliders for the correction. Positions are saved (GSettings,
  `org.gnome.shell.extensions.cvd-filter`), and `gsettings` / dconf-editor changes show up in the menu.

Click the panel icon to open the menu. Start with a strength of about 60%.

Not covered: the screen magnifier draws its own copy of the screen, which the filter does not touch.

The color math is shared with the Cinnamon applet and the KDE tool of the same package (`cvd-core.js`).
License: GPL-2.0-or-later.
