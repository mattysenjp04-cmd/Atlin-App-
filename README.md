# Atlin App

![Atlin App](thumb.png)

Stock, decanting, mixing, QC, picking lists, clients and accounting for Atlin Chemicals, all in one page.

## What is in here

- `index.html`: the whole app. It is one file, the same as the "Atlin App Production" artifact in Claude.
- `thumb.png`: the preview picture.

## Animations

Screens, lists and pop-ups slide and fade in gently, using Motion (the plain version of Framer Motion). It only changes how things appear, never your data or what buttons do. If a phone or computer is set to reduce motion, the animations switch off.

## Speed

Saving, opening screens and picking up other staff's changes are kept quick even as the records grow. After a save the app only re-checks the records that changed (not the whole company's data), each product's stock figures are worked out once per screen, and the office PC sends the page and data compressed. None of this changes your data or what any button does.

## How to open it

The live app is the Claude artifact. This repository keeps a safe copy of it, so every change has a history you can go back to.

To look at it on your computer, download `index.html` and double-click it. Saving shared data only works inside the Claude artifact.
