# Save campaign attachments

- Add original file content storage to the existing campaign upload records in Neon.
- Preserve the ICP PDF when it is uploaded and save the original CSV in bounded chunks alongside browser-side lead parsing.
- Add a campaign file endpoint that streams either attachment back, with safe filenames and inline-open or download modes.
- Add Open and Download actions to each available file on the campaign Files tab; clearly mark older records whose original bytes were not retained.
- Test the helpers, typecheck, and run a browser upload/reopen/download flow. Existing campaigns cannot recover originals that were never stored; re-uploading is required.
