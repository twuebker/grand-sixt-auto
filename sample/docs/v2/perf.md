# Perf per tier (base v2)

Headless Chromium, real GPU via ANGLE/GL (Intel Iris Xe), `tools/shots.mjs … perf`. Desktop is 1280×720. "Mobile" is 375×812 at dpr 3 with 4× CPU throttle. Draw calls and triangles are the max over the run and include the shadow pass. Headless fps is indicative only.

Cells are fps / draw calls / triangles.

| Tier | | Desktop foot | Desktop drive | Mobile 4× foot | Mobile 4× drive |
|---|---|---|---|---|---|
| Low | before | 59.3 / 133 / 522k | 55.1 / 159 / 529k | 58.5 / 132 / 522k | 59.1 / 147 / 529k |
| Low | **after** | 60.1 / **83 / 186k** | 55.1 / **95 / 210k** | 60.2 / **80 / 170k** | 59.9 / **90 / 193k** |
| Medium | before | 60.1 / 137 / 729k | 43.3 / 163 / 740k | 55.2 / 136 / 729k | 54.7 / 153 / 740k |
| Medium | **after** | 60.2 / **87 / 222k** | 46.3 / **99 / 259k** | 60.3 / **84 / 198k** | 59.9 / **96 / 232k** |
| High | before (AO on) | 60.1 / 168 / 752k | 47.4 / 192 / 767k | 51.2 / 167 / 752k | 43.1 / 182 / 758k |
| High | after (AO off) | 60.0 / 154 / 335k | 51.9 / 164 / 411k | 60.2 / 153 / 292k | 60.1 / 163 / 362k |

Low and Medium are within the phone budget (≤ 100 draws, ≤ 300k tris). Medium while driving is close to the limit (96–99). High only reports.
