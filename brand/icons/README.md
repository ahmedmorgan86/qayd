# أيقونات قيد — Qayd icons

العلامة الموجودة أصلًا في المنتج (نفس مسار `public/static/qayd-mark-tile.svg`)، على اللون الأخضر
الأساسي بدل التركوازي/الإنديجو اللي كانت مرسومة عليه.

The product's own mark, unchanged in shape, on the brand green instead of the indigo tile it was
drawn on. Nothing here is a new design: the glyph path is copied from the mark the header, the
favicon and the app icon already use.

## اللون | Colour

`#19634d` — `--green` in `src/public-ui.js` and `--brand` in the app's light theme. It is the primary
brand green; `#124b3a` (`--green-deep`) is its darker pair and is not used here. The glyph is `#ffffff`.

## الملفات | Files

| File | Size | Use |
| --- | --- | --- |
| `icon.svg` | 1024 | الماستر — master, rounded tile |
| `icon-small.svg` / `favicon.svg` | 1024 | نسخة الأيقونة الصغيرة (16–32): الحلقة أتخن والشرطتين بقوا واحدة | the 16–32px cut: the ring is heavier and the two ticks become one, because at 16px they are 1.2px and vanish |
| `icon-square.svg` | 1024 | مربّع من غير حواف مدورة — لـapple-touch ولأي نظام بيقص الحواف بنفسه |
| `icon-maskable.svg` | 1024 | خلفية كاملة والعلامة جوه الهامش الآمن (20%) |
| `icon-adaptive-foreground.svg` | 1024 | أندرويد adaptive: العلامة بس على شفاف |
| `icon-glyph.svg` | 1024 | العلامة لوحدها على شفاف |
| `android/mipmap-*/ic_launcher.png` | 48 / 72 / 96 / 144 / 192 | أيقونة أندرويد التقليدية |
| `android/mipmap-*/ic_launcher_foreground.png` | 108 / 162 / 216 / 324 / 432 | adaptive foreground (108dp) |
| `play-store-icon-512.png` | 512 | Google Play |
| `web/icon-*.png` | 16–512 | PWA / favicon |
| `web/apple-touch-icon-180.png` | 180 | iOS |
| `web/maskable-512.png` | 512 | maskable، هامش آمن 20% |
| `windows/qayd.ico` | 16/24/32/48/64/128/256 | ويندوز |

## ملاحظة على المقاسات الصغيرة | Small sizes

من 48 بكسل وطالع الأيقونة هي العلامة كاملة (الحلقة + الشرطتين + الخط الأرضي). تحت 48 الحلقة كانت
بتضعف والشرطتين بتختفوا، فالنسخة الصغيرة بتزوّد وزن الحلقة وتدمج الشرطتين في واحدة. الشكل نفسه
مش اتغيّر — نفس المسار بنفس النِسَب.
