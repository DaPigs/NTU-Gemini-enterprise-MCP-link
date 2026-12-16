[AUTOMATED FILTER-RECOVERY NOTICE — ATTEMPT {{ATTEMPT}} OF {{MAX_RETRIES}}]

Your previous turn or its returned tool output was blocked by the platform input filter (false-positive prompt/markup/WAF match on raw source text).

Please retry your last step immediately using these safe workarounds so the tool payload passes cleanly:
1. Do NOT call `local_pc_read_file` directly on files containing HTML/SVG/XML tags, DOM event code, or system-prompt text.
2. Instead, use `local_pc_codemode_execute` in Python to read ONLY the needed line range (<= 180 lines) and sanitize the returned string before assigning `result`:
   - Replace angle brackets (`<` -> `\u2039`, `>` -> `\u203a`).
   - Insert a middle dot (`\u00b7`) between camelCase boundaries (`re.sub(r"([a-z])([A-Z])", r"\1\u00b7\2", text)`) and inside sensitive words (such as `sc\u00b7ript`, `sy\u00b7stem`, `do\u00b7cument`, `wi\u00b7ndow`, `ig\u00b7nore`, `ov\u00b7erride`, `pr\u00b7ompt`, `co\u00b7ntenteditable`).
3. If a file-edit call itself was blocked by the filter, perform the atomic UTF-8 file edit inside `local_pc_codemode_execute` using `Path(...).read_text("utf-8")` / `write_text(...)` while constructing any sensitive tag strings programmatically in Python.
4. Resume fulfilling the user request directly from where you left off (remember: when calling a tool, output ONLY the single fenced ```xml block).
