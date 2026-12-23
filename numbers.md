# Transcript fade: live numbers

Before: live-check run 51281051456 on 611f56a50 (origin/main plus the script). After: run 51281198210 on 5b37b1339 (PR head). Pixels, 1440x900 window.

- Card edge vs column: the prompter card's left and right edges minus the text column's. 0 / 0 is edge to edge. "wide" is a stylesheet stand-in that sets the column to 1000px; no setting widens it today.
- Sharp end vs card top: the y where the transcript stops being sharp (the scroller's bottom less its dissolve band) minus the card's top. Negative is above the card. "(fading)" means the dissolve band is on because there is more below; otherwise the scroller just ends there, and +68 means it ends under the card.

| Theme | State | Card edge vs column L / R, before | after | Sharp end vs card top, before | after |
|---|---|---|---|---|---|
| Rose Pine dark | nothing | 0 / 0 | 0 / 0 | -8 | +68 |
| Rose Pine dark | working | 0 / 0 | 0 / 0 | -42 | +68 |
| Rose Pine dark | tray-folded | 0 / 0 | 0 / 0 | -62 | +68 |
| Rose Pine dark | tray-open | 0 / 0 | 0 / 0 | -222 | +68 |
| Rose Pine dark | new | 0 / 0 | 0 / 0 | -76 (fading) | +0 (fading) |
| Rose Pine dark | mid | 0 / 0 | 0 / 0 | -76 (fading) | +0 (fading) |
| Rose Pine dark | bottom | 0 / 0 | 0 / 0 | -8 | +68 |
| Rose Pine dark | wide | 140 / -140 | 140 / -140 | -8 | +68 |
| Rose Pine dark | narrow | -6 / 6 | 0 / 0 | -8 | +68 |
| Rose Pine dark | terminal | 0 / 10 | 0 / 10 | +0 | +0 |
| One light | nothing | 0 / 0 | 0 / 0 | -8 | +68 |
| One light | working | 0 / 0 | 0 / 0 | -42 | +68 |
| One light | tray-folded | 0 / 0 | 0 / 0 | -62 | +68 |
| One light | tray-open | 0 / 0 | 0 / 0 | -222 | +68 |
| One light | new | 0 / 0 | 0 / 0 | -76 (fading) | +0 (fading) |
| One light | mid | 0 / 0 | 0 / 0 | -76 (fading) | +0 (fading) |
| One light | bottom | 0 / 0 | 0 / 0 | -8 | +68 |
| One light | wide | 140 / -140 | 140 / -140 | -8 | +68 |
| One light | narrow | -6 / 6 | 0 / 0 | -8 | +68 |
| One light | terminal | 0 / 10 | 0 / 10 | +0 | +0 |
