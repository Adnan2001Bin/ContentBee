# Test scene library (A7, testing only)

Empty background photos for the image engine's scene library while testing (DECISIONS 2026-12-17: a pre-made library
for testing, OpenAI scenes in production). Source: Pexels (Pexels licence: free to use, no attribution required). No
people, no products, no logos or text. The image files are git-ignored (no redistribution as a collection); `scenes.json`
(the tags the library reads) and this list are tracked. Use it with `SCENE_LIBRARY_DIR=test-assets/scenes` (absolute
path in `.env`); without the folder the library falls back to the scenes our code draws (CI).

Re-download each file (1920 px wide) from
`https://images.pexels.com/photos/<id>/pexels-photo-<id>.jpeg?auto=compress&cs=tinysrgb&w=1920`
(10739624 is served as `.png?…&w=1920&fm=jpg`).

Tags: seasons are hemisphere-neutral (the engine works out the season from the market pack, so the same file is a
northern December's and a southern July's winter); categories are onboarding starter ids (`*` = any business); `surface`
is the band of the photo's height (top–bottom) where a flat surface shows, so the product's lowest pixels stand on it
(0–1: a surface seen from above; none: a backdrop); `light` is where the light comes from, when it is clear.

| File | Pexels id | Scene id | Seasons | Categories | Moods | Surface | Light |
|---|---|---|---|---|---|---|---|
| p347139.jpg | 347139 | wood-boards-shop | any | * | warm, calm, bold | 0.7–1.0 | top |
| p347140.jpg | 347140 | wood-table-garden | spring, summer | * | fresh, warm | 0.71–1.0 | – |
| p1471120.jpg | 1471120 | grey-wall-floor | any | * | calm, fresh | 0.74–1.0 | – |
| p16408400.jpg | 16408400 | beige-wall-stripes | spring, summer | * | warm | none | right |
| p28005518.jpg | 28005518 | white-wall-fins | any | * | calm, fresh | none | right |
| p6279955.jpg | 6279955 | beige-angles | any | * | warm, calm | none | – |
| p4252522.jpg | 4252522 | paper-layers | any | * | calm, fresh | none | – |
| p6793893.jpg | 6793893 | palm-shadow | summer | fashion, beauty, food, other | warm, bold | none | left |
| p3873802.jpg | 3873802 | white-plaster | any | * | calm, fresh | none | – |
| p12998745.jpg | 12998745 | beige-plaster | any | * | warm, calm | none | – |
| p14249937.jpg | 14249937 | stone-wall | autumn | * | warm | none | – |
| p247719.jpg | 247719 | concrete | any | electronics, fitness, fashion, other | calm, bold | 0.0–1.0 | – |
| p7794365.jpg | 7794365 | linen | any | fashion, food, beauty, other | calm, warm | 0.0–1.0 | – |
| p36346049.jpg | 36346049 | woven-fabric | autumn, winter | fashion, other, food | warm | 0.0–1.0 | – |
| p6843273.jpg | 6843273 | blue-cloth | winter, spring | beauty, fashion, other | fresh, calm | 0.0–1.0 | – |
| p3847496.jpg | 3847496 | marble-white | any | beauty, food, fashion, electronics, other | calm, fresh | 0.0–1.0 | – |
| p1101122.jpg | 1101122 | marble-grey | any | beauty, food, electronics, other | calm | 0.0–1.0 | – |
| p7135013.jpg | 7135013 | pastel-mint | spring, summer | * | fresh, calm | none | – |
| p7130555.jpg | 7130555 | pastel-violet | spring | beauty, fashion, other | fresh, bold | none | – |
| p7135058.jpg | 7135058 | pastel-blush | spring, summer | * | fresh, warm | none | – |
| p24560464.jpg | 24560464 | bokeh-silver | winter | * | calm, bold | none | – |
| p5804710.jpg | 5804710 | bokeh-warm | winter, autumn | * | warm | none | – |
| p17902901.jpg | 17902901 | bokeh-green | spring, summer | * | fresh, bold | none | – |
| p19969604.jpg | 19969604 | bokeh-white | winter | * | fresh, calm | none | – |
| p34741690.jpg | 34741690 | bokeh-gold | winter | * | warm, bold | none | – |
| p34189167.jpg | 34189167 | snow | winter | * | fresh, calm | 0.0–1.0 | – |
| p29429363.jpg | 29429363 | leaves-pale | autumn | * | warm, calm | 0.0–1.0 | – |
| p5595023.jpg | 5595023 | leaves-on-wood | autumn | * | warm, bold | 0.0–1.0 | – |
| p40894361.jpg | 40894361 | leaves-copper | autumn | * | warm, bold | 0.0–1.0 | – |
| p10739624.jpg | 10739624 | beach-sea | summer | * | fresh, warm | 0.42–1.0 | – |
| p18763041.jpg | 18763041 | sand-wave | summer | * | fresh | 0.0–1.0 | – |
| p5023251.jpg | 5023251 | sand-ripples | summer | * | warm, calm | 0.0–1.0 | – |
| p7141157.jpg | 7141157 | blossom-green | spring | * | fresh | none | – |
| p10989225.jpg | 10989225 | meadow | spring, summer | * | fresh, warm | none | – |
