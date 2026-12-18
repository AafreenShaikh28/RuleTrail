# Recorded runs

Visitors without a model key can use **Replay a recorded run**. That button replays a real run saved here, then re-checks it against the live publishers. It reads every cited section again (with the visitor's consent, hash-checked) and runs every quote through the same checker as a live answer. Each citation then shows "re-verified now ✓" or "changed since recording ✗".

The button appears only when `index.json` lists at least one recording. This folder ships empty: every recording must come from a real run with a real model. Never add a hand-made file or one from the scripted test router.

## Make a recording

1. Run RuleTrail with a real model: `./scripts/dev.sh`, open http://app.localhost:8080/, and add your key in **⚙ AI model settings**. The key stays in your browser tab. It is not saved in the recording.
2. Ask a question in Fast mode (or Agent mode) and allow the publishers.
3. Under the answer, click **Save as recording**. The button appears only for answers made with a real model. The file it downloads is the normal export plus a `recording` block: `model`, `router_host`, `recorded_at` and `mode`.
4. Open the file and check it contains no key or other secret. It should only hold the answer, the event trail and that block.
5. Move it into this folder under a short name made of letters, digits, `.`, `-` or `_`, for example `bread-market.json`.
6. List it in `index.json`:

   ```json
   {
     "format": "ruletrail-recordings/1",
     "recordings": [
       { "file": "bread-market.json", "title": "Selling bread at a weekend market",
         "question": "Can I sell home-baked bread at a weekend market in Fernhill?",
         "model": "<model id from the file's recording block>", "date": "<recorded_at from the file>" }
     ]
   }
   ```

7. Rebuild with `node frontend/build.mjs --config frontend/config/local.json --out frontend/dist`. The build copies this folder to `dist/recordings/`.

With one recording, the button loads it directly. With several, it shows a list.
