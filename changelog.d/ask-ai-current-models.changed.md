- **Ask AI offers the current models, and keeps them current.** The Claude
  list is now Fable 5.2, Opus 5.5, Sonnet 5.5 (the new default) and Haiku 5.5
  (autocomplete); OpenAI is GPT-6.2 Astra / GPT-6.2 Sol / GPT-6 Luna; Gemini is
  Gemini 4 Carbon / Neon / Hydrogen and 3.5 Flash-Lite (2.0 Flash and 1.5 Pro
  are shut down, as are o4-mini and Grok 2). Once a key is set, each provider's
  models endpoint is asked which models that key can use, merged after the
  hand-picked list (`llm:listModels`, `providers/models.ts`), so new models
  appear without a Snakie update; the hand-picked list is the fallback. A saved
  choice the list no longer offers falls back to the default. Claude requests
  ask for a server-side fallback on models that support it and say so when
  every model declines; autocomplete turns thinking off (or to low effort where
  it can't be off) so its small token budget isn't spent thinking. OpenAI
  reasoning models get `max_completion_tokens` for autocomplete.
