# Third-party notices and license attributions

This service packages a stateless RunPod Serverless GPU forced-alignment worker for Thai subtitle timing. Model weights are fetched at image-build time only and verified by exact byte size and SHA-256 digest against `MODEL_MANIFEST.json`; no weights are checked into this repository and runtime network access to model hubs is disabled (`HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`).

## Acoustic model (`CC-BY-SA-4.0`)

- **Model:** [`airesearch/wav2vec2-large-xlsr-53-th`](https://huggingface.co/airesearch/wav2vec2-large-xlsr-53-th)
- **Author / Attribution:** VISTEC-depa Thailand Artificial Intelligence Research Institute (`AIResearch.in.th` / PyThaiNLP contributors; Wannaphong Phatthiyaphaibun, Charin Polpanumas, et al.)
- **Pinned Git revision:** `3155938c549b23eee16b1d4b55dcb161b7fe4bcf`
- **Base checkpoint:** `facebook/wav2vec2-large-xlsr-53` (Apache-2.0)
- **License:** [Creative Commons Attribution-ShareAlike 4.0 International (`CC-BY-SA-4.0`)](https://creativecommons.org/licenses/by-sa/4.0/)
- **Notice obligations:** Keep this attribution, pinned source link, license URL, and indication of whether model weights were modified alongside any container image distributing these weights. This worker executes unmodified checkpoint weights (`pytorch_model.bin` SHA-256 `54824f24eb41e1b095bcc1d1b735da40b344ed24e484abccfd0795d0036418b8`) for CTC log-probability inference and emits numeric frame timestamps only.

## Runtime Python & system libraries

- **PyTorch (`torch`):** BSD-3-Clause
- **Hugging Face Transformers (`transformers`) & `huggingface_hub`:** Apache-2.0
- **NumPy (`numpy`) & SciPy (`scipy`):** BSD-3-Clause
- **PySoundFile (`soundfile`) & `libsndfile1`:** BSD-3-Clause / LGPL-2.1+ (dynamically linked system shared library)
- **RunPod Python SDK (`runpod`):** MIT
