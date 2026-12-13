# Preview recovery rehearsal · 2026-12-13 ICT

The 37 published video URLs yielded 37 MP4 files. A local copy restored into an empty directory and matched all source bytes. Poster files were not exposed by the catalog export. This rehearsal is on one machine. Off-host retention, poster recovery, publication and a production restore remain open.

Use a clean directory containing the authorized media with their original flat filenames. Check its inventory against the catalog before archiving. The script includes MP4, WebM, JPEG, PNG and WebP names made up of letters, digits, hyphens and underscores. Keep both the complete archive and a trusted copy of its manifest. An unsigned checksum alone cannot authenticate an untrusted archive.

```sh
node scripts/verify-hero-168-preview-archive.mjs
node scripts/style-preview-archive.mjs archive ./style-previews ./backup
node scripts/style-preview-archive.mjs restore ./backup ./rehearsal
diff -qr ./style-previews ./rehearsal
```

## Recipe reproduction

Local comparisons use the first featured layout and a fresh Thai sentence in the shared Motion renderer. These are candidate insert studies, not complete replacement videos. They deliberately exclude paid generations, customer media and presenter synthesis.

| Catalog example | What the recipe can reproduce | Required before replacing the example |
| --- | --- | --- |
| Pixza Bio Shop | Bento insert and brand colors | A product demonstration or an example made entirely from the supported motion layouts |
| Walking neighborhood tour | Stock and paper headline | Verify recognizable locations, continuity and permissions |
| Technician three tips | Step insert | Establish that the source shows the same equipment and actual process |
| Heritage street food | Place and process sequence | Check food, location, preparation and reveal match |
| News fast and Listicle fast | Headline and step inserts | Replace the shared courier ending with an ending supported by each script |

Keep existing previews until a normal create run with a new brief matches each proposed example. Confirm speech, captions, phone readability and the closing shot. Retain the previous version with its poster for rollback. See HERO-184 for scoring and HERO-185 for direction inheritance.
