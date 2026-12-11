"""Errors for strict non-streaming Qwen TTS generation."""


class GenerationLimitExceeded(RuntimeError):
    """No EOS was produced within the requested audio-token budget."""

    def __init__(self, max_tokens: int):
        self.max_tokens = max_tokens
        super().__init__(f"No EOS before audio token limit ({max_tokens})")
