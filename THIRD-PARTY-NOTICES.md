# Third-party components

Shipped in the installer or downloaded from its original source on first run. Each keeps its own licence.

| Component | Use | Licence |
| --- | --- | --- |
| Electron, Chromium | Application shell | MIT, BSD and others (`LICENSES.chromium.html` in the app folder) |
| React, zod, MCP SDK, electron-updater, koffi | Libraries | MIT |
| playwright-core | Page reading in tests | Apache-2.0 |
| transcribe.cpp | Runs the speech model | MIT |
| Cohere Transcribe 2.0 nano, and the 2B model on 8 GB NVIDIA cards | Speech recognition model | Apache-2.0 |
| sherpa-onnx | Voice activity detection and speech output | Apache-2.0 |
| Silero VAD | Voice activity model | MIT |
| ONNX Runtime | Runs the text-reading models | MIT |
| PP-OCR (PaddleOCR) | Reading text on the screen | Apache-2.0 |
| llama.cpp | Runs the language model | MIT |
| Qwen3.5-4B, and its MTP draft model on 8 GB NVIDIA cards | Language model | Apache-2.0 |
| MPFB 2 (MakeHuman Plugin for Blender), downloaded on first use and run inside Blender | Realistic people | GPL-3.0 (code), its source is in the downloaded add-on and at github.com/makehumancommunity/mpfb2 |
| MakeHuman system assets, downloaded on first use | Skin, hair and clothes | CC0 |
| Poly Haven models, downloaded one at a time on request. Powered by [Poly Haven](https://polyhaven.com) | Finished realistic models | CC0 |
| NVIDIA CUDA runtime (only on PCs with an NVIDIA card) | Runs the language model on the graphics card | NVIDIA CUDA EULA |
| Piper voice `ar_JO-kareem`, Supertonic 3 voices | Spoken replies | See the model card inside each downloaded folder |
| Microsoft Visual C++ runtime | Needed by the engines | Microsoft redistributable terms |
| .NET 10 runtime | Control service | MIT |
