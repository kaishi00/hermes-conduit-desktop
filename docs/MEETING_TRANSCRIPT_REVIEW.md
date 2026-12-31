# Review a meeting transcript locally

Open **Artifacts → Review meeting transcript**, confirm that you have permission to use the transcript, then choose a UTF-8 WebVTT (.vtt) file on this computer. This does not attach a file to Bot Chat, join a meeting, or enable capture. It works without a transcription service or model.

- Read the speaker and original start/end timestamps next to each quote. A source without a speaker label stays unattributed. English cue text beginning with “Decision:” or “Action item:” can suggest a label; nothing is selected automatically. Other languages and unlabeled statements can be classified manually.
- Set **Skip**, **Note**, **Decision** or **Action item** for each quote. Choose **Review** to see *only* the selected quotes. Press a source timestamp to return to that exact cue, including on another page. A speaker is not necessarily the person responsible for an action.
- **Copy reviewed notes** writes those quotes, source filename, cue numbers, speakers and timestamps to the system clipboard. It does not send an email or create a task. If the clipboard is synced, the operating system controls the sync.
- Close the dialog or uncheck the permission box to discard the in-memory draft. Neither action removes the original file or clears material already copied to the clipboard.

This first version handles at most 2,000 chronological (possibly overlapping) cues, 8,192 characters per cue and a file smaller than 1 MB. It accepts optional cue IDs, cue settings, simple emphasis/class tags and an optional single WebVTT voice tag per cue. Multiple voices inside a single cue, malformed timing, unsupported markup, ambiguous speaker boundaries, control or directional formatting characters in source labels, or an incomplete import are rejected rather than silently assigning words to the wrong person. This is extractive review, not a generated summary or a meeting provider connector.
