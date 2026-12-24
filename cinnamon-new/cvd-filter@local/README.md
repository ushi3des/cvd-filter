# CVD Filter

A Cinnamon applet that applies a color vision deficiency filter to the whole screen.

- **Correction** for protan / deutan / tritan color vision: the part of the picture a viewer cannot tell apart is moved onto a
  colour axis that does not change brightness, so gradations stay visible. Saturation is compensated automatically.
- **Preview**: below the settings in the panel menu, switch on "Simulate this color vision" to see the picture the way that color
  vision sees it (with its own **Severity** slider). While previewing, the correction sliders are dimmed.
- **Strength** and **Saturation** sliders for the correction; the settings window has the same options. Positions are saved.

Click the panel icon to open the menu. Start with a strength of about 60%. One instance at a time.

The color math is shared with the GNOME Shell extension and the KDE tool of the same package (`CvdCore.js`).
License: GPL-2.0-or-later.
