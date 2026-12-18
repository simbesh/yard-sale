# Vision benchmark

Run from the repo root with Bun, npm dependencies and ImageMagick 7 installed. The runner uses the same prompt, schema, validation and image width as the scanner. It never reads appdata. Photo bytes and results stay out of Git and the image.

```sh
npm run benchmark -- --prepare
npm run benchmark -- --run
```

Preparation downloads and verifies six fixed Wikimedia Commons photos. It needs no key. The second command uses the configured OpenRouter key or key file and makes **12 billable requests**. Each model sees the same six stripped JPEGs, one request at a time, with no retry. The default pair is GPT-6 Luna and DeepSeek V4.1 Flash 1214. To run a different set, pass explicit [OpenRouter model IDs](https://openrouter.ai/api/v1/models).

```sh
npm run benchmark -- --run google/gemini-3.8-flash qwen/qwen3.8-27b anthropic/claude-sonnet-5.5
```

Results are written incrementally to `benchmark/results/<timestamp>.jsonl`. Inspect model outputs before ranking. A valid response can still be wrong. Report failed responses separately. Missing cost fields count as unpriced and the reported USD total excludes those calls.

## Reading the scores

The 13 target annotations in [fixtures.json](fixtures.json) are a small hand-labelled subset. A name match counts toward recognition. A match with at least 0.30 intersection over union against the approximate target box also counts toward localisation. One prediction can match only one target. The sign should produce zero finds. Review every reported tag manually. These photos do not establish resale prices or exhaustive precision. Synonyms and grouped items can affect the scores. Collect more scenes with clearly marked prices, identical products and known resale outcomes before picking a model for production.

## Photo credits

The runner verifies original files against SHA-256, reduces widths above 960 pixels, removes metadata and recompresses to JPEG. The original licences apply to the respective photos.

| ID | Source | Author | Licence |
| --- | --- | --- | --- |
| 0 | [Thrift store goodies](https://commons.wikimedia.org/wiki/File:Thrift_store_goodies.jpg) | Valerie Everett | [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/) |
| 1 | [Community Closet](https://commons.wikimedia.org/wiki/File:CommunityClosetThriftStoreItems.jpg) | Sparklingdawg | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) |
| 2 | [Yard sale display](https://commons.wikimedia.org/wiki/File:Yard_sale,_rummage_sale,_garage_sale,_tag_sale,_charity_sale_-_horizontal.JPG) | ResaJoan | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| 3 | [Dutch thrift store window](https://commons.wikimedia.org/wiki/File:Knick_knacks_in_Dutch_thrift_store.jpg) | Someone Not Awful | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
| 4 | [Yard sale sign](https://commons.wikimedia.org/wiki/File:Yard_Sale_Sign.jpg) | Rick Obst | [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/) |
| 5 | [Green Street yard sale](https://commons.wikimedia.org/wiki/File:2011-02-12_Yard_sale_on_Green_St_3.jpg) | Ildar Sagdejev | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) |
