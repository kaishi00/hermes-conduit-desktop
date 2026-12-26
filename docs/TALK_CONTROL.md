# Talk, it clicks

In **Settings → Browser & this computer → Control from Hermes**, enable control
and wait for the driver. Under **Talk, it clicks**:

1. Enter a target application name (for example, Safari).
2. Hold the button, wait for the microphone indicator, speak a short command
   such as “scroll down” or “scroll up by five,” then release. For a precise
   scroll count, say one through five or type digits from 1 to 30. If you see
   “scroll down to pages” or “scroll up for times,” choose a number from 1 to 5
   or edit the words yourself. Choosing a number only changes the draft.
   Space or Enter also works while the button is focused.
3. Review or edit the transcript, then select **Preview**. Preview posts no input.
4. Select **Run** for a supported preview. A different command or application
   needs a new preview. The existing Control from Hermes stop bar remains in
   force. Held actions show a native confirmation with the action, target and
   reason. Cancel is the default. On macOS, “click Play” can target an exact,
   unique named control in the selected app window. It is outlined and checked
   again before an approved press. Pointer clicks and denied actions cannot run.
5. For longer requests, paste the transcript into your intended Hermes chat.
   The panel does not send a chat message on its own.

Talk uses the offline speech model installed in **Wake phrase**. Install the model
there separately if you don't have one; Wake phrase listening does not have to
be enabled. Talk doesn't download a model or fall back to Hermes dictation.
The microphone opens only for a ready hold; release closes it before the local
recognizer finishes the text. Keep holding until **Listening** appears before
speaking. Releasing while the model opens shows a retry hint and leaves
the previous draft in place. Cancelling, changing the target, leaving the panel,
locking or suspending the computer, or reaching the 20-second hold limit
discards the take. A failed, canceled or silent take leaves your command
unchanged. Only new words replace it. Starting a hold always clears the
previous preview. Switching dashboards or profiles clears the draft and
cancels any pending take. No recording is kept.

The optional model-ready checkbox is off by default. When enabled in this
panel, a successfully finished hold keeps only the local model in memory for
up to 45 seconds. The microphone, recognition session and audio context close
before the text appears. No audio or recognition state is reused. Leaving
this panel, changing the target, using Stop, or turning off the option discards
the retained model. Another voice mode can claim the microphone without
waiting for the model to expire.

This is not a global hotkey, a live screen broadcast, or automatic execution
of partial transcripts. The hold/release workflow draws on
[Freefall](https://github.com/walidboulanouar/freefall) and reuses Conduit's
sandboxed local listener, without a new speech provider, permission path, or driver.
