# Phone attachments

Pair a phone as usual (Settings → Phone). Prefer Tailscale-only access. Select one or more files using the paperclip, or paste a file or screenshot into the message composer. Remove individual files before sending. You can also send attachments without typing a message. The phone transfers files only on Send and shows upload progress. Normal text paste is unchanged. Clipboard file support depends on what the browser/operating system exposes as `File` objects; the file picker remains available. Desktop already supports pasting images and local files with a usable path; the existing paste handler now also checks clipboard items when the files list is empty.

Uploads use raw HTTP bodies streamed into a private, randomly named OS temporary directory, with a separate random ID per file. No upload goes into the project automatically, and the phone cannot supply a host filesystem path. Existing pairing and write-header checks protect both upload and discard. Unsent uploads are discarded on client failure, after 30 minutes, or when Phone is turned off. Sent files remain in the OS temporary directory because an agent may need their path later; the OS may eventually clean them. Treat these as temporary working copies, not durable chat storage. Use a trusted network/Tailscale; the original phone service is HTTP.

The limits are 256 MiB per uploaded file, 1 GiB of reserved storage for one running phone-server instance (including sent files), and 32 MiB of prepared content per message. The original 5 MiB direct-image limit and 50 MiB document extraction limit still apply. Larger non-image files and unsupported binary formats are passed to the local agent by path. Office document expansion is bounded to 64 MiB per file for phone uploads. There is no six-file count limit. Providers and their sandboxes can still impose their own limits. The size guards are transport/resource protections, not provider quotas. Old temporary files from past server runs are subject to OS cleanup, not the current server's quota. SSH workspace uploads are not supported.

The existing agent attachment representation is reused: supported images as image content, supported documents as extracted text, other files as paths. The remote operation does not read or clear the desktop's draft chips. If a submission fails before acknowledgement, the files remain selected for retry. A lost response after a message was accepted is ambiguous; check the chat before retrying.

## Verification

```sh
node --test test/phone-attachments.test.js test/extract.test.js
```

Real-agent, macOS Electron and physical Android/iOS clipboard behavior still require device testing.
