"""Loads an Apple DepthPro2 variant (DEPTH_MODEL, default apple/DepthPro2-S) and runs metric depth inference.

Heavy imports live inside functions so the API module (and its tests) import without torch.
"""

import os
from functools import partial

DEFAULT_MODEL = 'apple/DepthPro2-S'  # 24M params; apple/DepthPro2-H is the 872M one


def _disable_tls_verify():
    """Opt-in (DEPTH_INSECURE_TLS=1) for networks whose proxy re-signs HTTPS with a CA the container lacks."""
    import httpx2  # the HTTP client huggingface_hub uses
    from huggingface_hub import set_client_factory
    from huggingface_hub.utils._http import hf_request_event_hook

    set_client_factory(lambda: httpx2.Client(
        verify=False, follow_redirects=True, timeout=None,
        event_hooks={'request': [hf_request_event_hook]},
    ))


def _pick_device(torch):
    if torch.cuda.is_available():
        return 'cuda'
    if torch.backends.mps.is_available():
        return 'mps'
    return 'cpu'


class DepthEstimator:
    def __init__(self):
        import torch
        from huggingface_hub import hf_hub_download
        from safetensors.torch import load_file
        from depth_pro_2 import DepthPro2
        from depth_pro_2.model import to_normalized_tensor
        from depth_pro_2.network.fov import FOVEstimator

        if os.environ.get('DEPTH_INSECURE_TLS') == '1':
            _disable_tls_verify()
        self.device = _pick_device(torch)
        # bfloat16 is the documented precision; CPU/MPS fall back to float32 for safety.
        dtype = torch.bfloat16 if self.device == 'cuda' else torch.float32
        model = DepthPro2.from_pretrained(os.environ.get('DEPTH_MODEL', DEFAULT_MODEL), precision=dtype)
        weights = hf_hub_download('apple/DepthPro2-focal', 'model.safetensors')
        model.fov = FOVEstimator(dtype)
        model.fov.load_state_dict(load_file(weights))
        self.model = model.to(self.device).eval()
        self.transform = partial(to_normalized_tensor, device=torch.device(self.device))
        self.torch = torch

    def infer(self, image, f_px=None):
        """image: HxWx3 uint8 RGB array. Returns (depth HxW float32 meters, focal length in px)."""
        with self.torch.no_grad():
            out = self.model.infer(self.transform(image), f_px=f_px)
        depth = out['depth'].float().cpu().numpy().squeeze()
        focal = out.get('focallength_px', f_px)
        return depth, float(focal) if focal is not None else None
