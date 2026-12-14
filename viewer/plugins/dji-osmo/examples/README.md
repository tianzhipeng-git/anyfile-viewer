# dji-osmo examples

- `sample-osmo.jpg` — An equirectangular JPEG panorama with a DJI `Osmo\0` Exif make and `OQ001`
  model and 15520 × 7760 SOF dimensions, matching the verified Osmo 360 photo layout.
- `sample-osmo.osv` — An MP4/OSV container with two 3840-square HEVC lens tracks and the Osmo 360
  capture signature, matching the verified dual-lens video layout.

Both files carry only the container/Exif metadata the probe and inspector read, so they stay tiny
while exercising the real parsing paths. Original Anyfile samples · Apache-2.0.
