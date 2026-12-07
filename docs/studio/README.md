# Forevergreen Studio

Studio lives at `/admin/content`. Netlify serves the existing React application and routes Studio API requests to one function. Firebase Auth handles Google sign-in, Firestore stores batches, posts, revision requests and approval history, and a private Firebase Storage bucket holds original and replacement photos.

## Configure a deploy preview

1. Start with a staging Firebase project. Enable Google sign-in, create the Firestore database, and add the Netlify preview hostname to Firebase Authentication’s authorized domains. Add the production hostname when deploying there. Set the existing `VITE_FIREBASE_*` configuration values to match the Firebase project. These web configuration values are public. Use a staging project to keep preview traffic away from production site data.
2. Create a dedicated Firebase Storage bucket for Studio in that Firebase project. Enable uniform bucket-level access and public access prevention. Apply [the deny-all Storage rules](storage.rules) to that dedicated bucket. If reusing an existing bucket, merge equivalent restrictions for `/studio/**` and verify that no overlapping rule grants access. Firebase rules add permissions across matching rules, so a deny rule cannot override another matching allow. Studio uses the server SDK to read and write photos and never creates Firebase download tokens. The repository’s existing Firestore rules deny client access to the Studio collections. Verify deployed Firestore rules still deny client access to every `studio*` collection.
3. Create a dedicated server service account for the Netlify function. Grant its required Firebase Authentication admin access for token verification and revocation checks, Firestore data access (for example, Cloud Datastore User), and Storage Object User on the Studio bucket only. Store the service account JSON as a Netlify **Functions** environment variable. Scope credentials to the environments where Studio should work.
4. Have each reviewer sign in with Google once. Look up their UID in Firebase Authentication and set the custom claim `studioAdmin: true` from a trusted machine with Firebase Admin credentials. Preserve the user’s other claims:

   ```js
   const user = await firebaseAuth.getUser(uid);
   await firebaseAuth.setCustomUserClaims(uid, { ...user.customClaims, studioAdmin: true });
   ```

   The reviewer signs out and back in to pick up the claim. To remove access, remove the claim and call `firebaseAuth.revokeRefreshTokens(uid)`. The server verifies revocation on every admin request.
5. Generate a random Dot token, for example with `openssl rand -hex 32`. Store it in Netlify and in Dot’s authentication settings. Keep Studio and Dot credentials out of build-scoped and `VITE_*` variables, Git, client code, and chat instructions. Deploy the branch as a Netlify Deploy Preview, then open `/admin/content` using an authorized account.

| Netlify Functions variable | Value |
| --- | --- |
| `STUDIO_FIREBASE_SERVICE_ACCOUNT` | JSON for the Firebase service account |
| `STUDIO_STORAGE_BUCKET` | Dedicated bucket name, without `gs://` |
| `STUDIO_DOT_TOKEN` | Random bearer token, at least 32 characters |
| `STUDIO_LIVE_PUBLISHING` | Leave unset or set to `false` |
| `STUDIO_POSTONCE_API_KEY` | Optional until live publishing is authorized. Server-side PostOnce Public API credential |
| `STUDIO_POSTONCE_ACCOUNTS` | Optional until live publishing is authorized. JSON mapping a platform name to its PostOnce account ID, for example `{"instagram":"account-id"}` |

Keep the preview and production live flag disabled for this rollout. Approval and batch approval record review decisions. Use Post now to queue selected YouTube Community posts or start PostOnce deliveries. When live publishing is separately authorized, configure a distinct connected PostOnce account ID for each platform and verify the mapping against PostOnce’s account list. An explicit **Send to PostOnce** then uploads the approved image to PostOnce and creates one delivery for the selected platform. PostOnce makes its uploaded copy available at a public media URL. **Check status** reads that delivery’s latest state. A send with an uncertain response can be resumed with the same provider idempotency key and unchanged payload. For a provider-confirmed terminal failure, inspect the delivery in PostOnce before taking any corrective action. Studio locks content after any delivery starts or YouTube Community is marked published.

## Connect Dot

Replace the placeholder server URL in [dot-actions.yaml](dot-actions.yaml), import it into the GPT’s Actions configuration, and set authentication to **API Key → Bearer** using the Dot token. The Actions file supports ChatGPT file attachments via `openaiFileIdRefs`. The server fetches only the documented ChatGPT file host, caps downloads at 4 MiB, and stores images privately. An HTTP integration can instead send `"image":{"type":"image/jpeg","base64":"…"}`. Use either a file attachment or inline image per request. Supported images are JPEG, PNG, and WebP.

| Method and path | Behavior |
| --- | --- |
| `POST /api/studio/dot/submit` | Send `sourceId`, `batchId`, `batchName`, `caption`, `hashtags`, `platforms`, `warnings`, and a photo. Use stable source and batch IDs. A batch holds up to 100 posts. An identical retry returns the existing post. Duplicate photo and copy pairs are rejected across batches. |
| `GET /api/studio/dot/revisions` | List pending requests, with original copy, instructions, warnings and an authenticated image path. Follow `next` with `?after=...` for additional pages. |
| `GET /api/studio/dot/image?id=REQUEST_ID` | Download the original private image for a pending revision using the Dot bearer token. This binary endpoint is intended for an authenticated HTTP client. In a GPT chat, use the original attachment or provide the image to Dot in that chat. |
| `POST /api/studio/dot/resolve` | Send `requestId`, `kind`, and updated `warnings`. For `caption`, provide `caption` and `hashtags`. For `image`, provide the replacement photo. |

Supply `warnings: { "factual": [], "attribution": [] }` with specific issues in the appropriate arrays. Ask Dot to flag unsupported claims, missing credits and unclear usage rights. Caption regeneration and image edits run through Dot’s request and response workflow. Dot should honor `brandingAuthorized` before changing branding and wait for the reviewer to approve the revised version. Reviewers can refresh Studio to see completed revisions. Dot’s token has no approval, administration or publishing authority.

## Local checks

```sh
npm ci
npm run build
npx tsc -p tsconfig.app.json --noEmit
```

Use `netlify dev` for the deployed API routing when local Firebase and Netlify settings are available. Before enabling Studio on the public site, verify Google sign-in and denial for a normal Firebase account, then submit a disposable test image to the staging host. Review it, request a revision, confirm the revised version needs a new approval, and inspect the destination status. Leave live publishing disabled throughout the smoke test.

Run the integration test using the Firebase CLI and Java. Use two terminals:

```sh
npx firebase-tools emulators:start --config tests/studio-firebase.json --project demo-forevergreen-studio --only auth,firestore,storage
```

```sh
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
FIRESTORE_EMULATOR_HOST=127.0.0.1:8089 \
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199 \
node tests/studio-emulator.mjs
```

The test uses a synthetic one-pixel image, disposable Firebase accounts and a mocked PostOnce API.

## Post now

Select destinations in the post, then use **Approve & next** to save and approve them with the caption. **Save edits** saves the same fields and leaves the post in review. **Post now** starts eligible PostOnce deliveries and queues YouTube Community when a browser worker is configured. The confirmation lists the destinations that will start. **Approve batch** records approvals. Each post starts separately through **Post now**.

Keep live publishing disabled during setup. To configure the YouTube handoff, set a separate Functions secret `STUDIO_YOUTUBE_WORKER_TOKEN` (at least 32 characters, distinct from the Dot token) and set `STUDIO_YOUTUBE_CHANNEL_HANDLE` to the exact channel handle, including `@`. The worker needs a browser session that can post on that channel. Keep the worker token in its secure configuration. The regular Dot intake token cannot access publishing jobs.

The browser worker uses bearer authentication on `/api/studio` with these actions:

| Method | Action | Inputs and result |
| --- | --- | --- |
| GET | `youtube-queue` | Returns up to 25 queued job IDs and approved versions. |
| POST | `youtube-claim` | JSON `{id, version, claimId}`, where `claimId` is a UUID chosen and persisted by the worker. Returns the caption, hashtags and required channel. |
| GET | `youtube-image` | Query `id`, `version` and `claimId`. Returns the private image for the claimed version. |
| POST | `youtube-complete` | JSON `{id, version, claimId, url}`. Records a verified `https://www.youtube.com/post/…` permalink. |

Before claiming, check that the browser is signed in and can open the correct channel's Community composer. After claiming, confirm the channel against the job, then use the returned image and copy. Publish at most once. Verify the matching post on the channel and record its permalink. If publication may have happened, check the channel before taking further action. A claimed job stays claimed across restarts and another worker cannot take it. Reuse the original claim ID to record an already-published post. Keep the browser worker disabled until its session and posting flow have been tested. The worker API does not sign into YouTube or operate a browser itself.

## Posting activity

The week runs Monday through Sunday in Eastern time. Each Studio photo is counted once, on the date its first destination is confirmed published. For PostOnce jobs, **Check status** records publication once PostOnce reports success. The chart starts collecting new confirmations with this feature. Existing historical posts without a confirmation date are excluded.

### Post next 3

Select a batch and click **Post next 3**. Studio shows up to three approved, unsent photos in batch order and lists every selected destination before you confirm. The approval versions and order are checked again on the server. If a selected platform lacks its publishing configuration, the run stops before reserving any jobs.

**Posting run log** shows the last photo selected, the photos published in order, and delivery status for each destination. Queued, claimed, or failed work stays visible in the original run. A later run picks up the next eligible photos without restarting previous deliveries. For PostOnce, use the individual post's **Check status** or **Resume send** control as appropriate. A queued YouTube job remains pending until the browser worker records its verified permalink.

Preview deploys can publish if they have live publishing enabled and real destination credentials. Use a staging Firebase project and test destinations when testing a real send, or use the emulator workflow for a dry run with mocked providers. Avoid pointing a live-enabled preview at the production publishing queue.

**Next 3 days** opens with the selected batch and preloads previews for up to nine unsent photos in batch order. Each day shows up to three photos, including drafts that still need review. Click a preview to open that photo. These are review slots and do not schedule publishing. Dot's existing Drive importer supplies the drafts.

### Crop photo

Use **Crop photo** on an unsent post to frame its current source image as Original, 1:1, 4:5, 3:4, or 9:16. Drag the preview or use the sliders. Saving a crop creates a new review version and preserves the source image in private Storage so **Restore original** can recover it. The revised photo keeps its caption and review warnings and needs fresh approval. Replacing the image starts a new crop source.

## Numbered Drive folders

The daily view starts at folder 1178 by default. Choose a different starting number in the selector. Studio imports direct child folders from Downloaded Photos in numeric order and retains posted and skipped folders as records. The history link opens the legacy batches.

The server uses a Google service account with read access to the source folder and the Drive API enabled. Set `STUDIO_DRIVE_SERVICE_ACCOUNT` if using a dedicated Drive reader. Otherwise Studio uses the existing Firebase service account. Caption preparation uses `STUDIO_OPENAI_API_KEY`. Keep both values in server-side environment variables.

Single-photo YouTube jobs use the existing Dot worker. Carousel jobs require an updated worker that reads the claim's `imageCount` and requests each zero-based `slide` index from `youtube-image` before publishing once. Enable `STUDIO_YOUTUBE_CAROUSELS` only after that worker has been tested without publishing. The browser can attach up to ten photos. X receives up to four separately ordered photos. The other limits follow PostOnce's posting API.

Run the folder regression checks with `node --test tests/studio-folders.test.mjs`. The Firebase emulator workflow also tests a two-image folder 1176 import with mocked Drive and caption services and publishing disabled.
