# YouTube Subscription Organizer

A browser extension that sorts your YouTube subscriptions into folders, with folders inside
folders as deep as you like, and drag and drop everywhere.

```
▾ Ungrouped            12
▾ Gaming               48
  ▾ Reviews            20
    ▸ Hardware reviews  9
  ▸ Let's plays        15
▸ Official channels    31
```

- **Folders in YouTube's sidebar:** a **Folders** section appears in YouTube's left sidebar,
  under Home and Subscriptions. Arrows open and close each folder, and folders stay open or
  closed the way you left them.
- **Drag and drop everywhere:** drag channels between folders, drag folders into other folders
  (or back out to the top), and drag up and down to put things in your own order. You can also
  drag a channel's name or picture from any YouTube page (a video, a search result, the
  Subscriptions feed) onto a folder in the sidebar.
- **One place per channel:** each channel lives in one folder. Dragging it somewhere else moves it.
- **Ungrouped:** new subscriptions land in **Ungrouped** at the top until you sort them.
- **Subscriptions feed by folder:** click a folder in the sidebar, or pick one above the
  Subscriptions feed, to see only that folder's videos. A folder includes its sub folders.
- **Counts:** each folder shows how many channels are in it, sub folders included.
- **Organizer page:** a full page for sorting lots of channels at once: search,
  Ctrl-click or Shift-click to select many channels, then drag them or use **Move to**.
- **Saved and synced:** your folders are saved in the browser and synced to your other computers
  signed in to the same browser account (up to about 2,500 sorted channels; beyond that they
  stay on this computer). **Save a backup** and **Load a backup** move them anywhere.

### New in 0.4

- **Earlier copies of your folders:** a copy is kept before changes (at most one an hour) and
  always before auto-sort, loading a backup or taking unsubscribed channels out. The organizer's
  **Earlier copies and problem reports** section lists the last 12, and **Put back** restores one.
  If the saved folders ever can't be read, they are kept as they were and the newest copy is used.
- **Problem report:** **Copy a problem report** copies a short text of what the organizer saw on
  the page (counts, versions, what went wrong and when) to pass on if something doesn't work.
  It has no channel names, folder names, links or account details in it.
- **Keyboard:** Tab to the list, then the arrow keys move between rows and open or close folders.
  Enter opens, Space selects, F2 renames, Delete puts a channel back in Ungrouped, and Alt with the
  up or down arrow moves a channel or folder up or down.
- **Sturdier on YouTube:** if YouTube draws the subscription list in a new way, a looser reading
  still finds your channels. If the Subscriptions feed changes so that videos can't be matched to
  channels, the folder filter shows every video and says so, instead of hiding them all.
- **First run:** the organizer says where to start when you have no folders yet.
- **Faster with big lists:** the list is drawn in one go, and the organizer shows 300 Ungrouped
  channels until you press **Show all**.

### New in 0.3

- **Your groups in YouTube's own Subscriptions list:** the Subscriptions part of YouTube's left
  sidebar shows your channels grouped, with arrows to open and close each group, in place of
  YouTube's flat list. YouTube's dot for new videos and its live badge stay on each channel.
  Any move, rename, new group or auto-sort shows there at once, with no reload. Fold
  **Your groups** to see YouTube's own list again. If your subscriptions can't be read, YouTube's
  list is left as it is and the groups get a **Folders** section of their own.
- **The organizer works right on YouTube:** a folder button in YouTube's top bar (or
  Alt+Shift+O) opens the full organizer as a panel beside the page: search, new folders,
  many channels at once, backups and auto-sort. Every change shows at once in the panel, the
  sidebar, the Subscriptions feed and your other YouTube tabs, with no reload.
- **Auto-sort:** press **Auto-sort** and it suggests a folder for each channel in Ungrouped,
  using the channel's name, description and recent video titles, and what's already in your
  folders. You see the whole list, untick or change any of them, then move them in one go;
  one Undo takes the whole sort back. When it isn't sure, the channel stays in Ungrouped.
  New folders (like Gaming or Music) are only suggested when at least two channels would go in.
  It all happens in your browser; nothing is sent anywhere but youtube.com.
- **Shows up without a reload:** YouTube tabs that were already open start working as soon as
  the extension is installed or updated, and an update takes over cleanly from the old version.
- **Narrow windows:** the Folders section also appears in the sidebar YouTube slides in when the
  window is narrow, and the top-bar button is always there.

### New in 0.2

- **Drag whole videos:** drag any video card (its picture or title) onto a folder to move that
  video's channel there. Channel names and pictures work too, from any YouTube page.
- **Right-click menu:** right-click a video or a channel on YouTube and choose
  **Move channel to folder**, with sub folders as sub menus.
- **Undo:** every move and delete shows an **Undo** button for a few seconds. On the organizer
  page, Ctrl+Z (Cmd+Z on a Mac) also works.
- **New subscriptions show up sooner:** after you press Subscribe or Unsubscribe, the list is read
  again a few seconds later.
- **Tidier sidebar:** fold the whole Folders section away with its arrow, and a long Ungrouped list
  shows 25 channels with a **Show all** button.
- **Faster and safer:** the Subscriptions feed filter remembers which channel each video belongs to,
  and a read that YouTube cuts off part way no longer drops channels out of Ungrouped.

It only reads your subscription list. It never subscribes, unsubscribes or changes anything on
your YouTube account, and it sends nothing anywhere except to youtube.com, as you.

## Install

Download the file for your browser from the [packages](packages) folder.

| Browser | File |
|---|---|
| Chrome | [youtube-subscription-organizer-chrome.zip](packages/youtube-subscription-organizer-chrome.zip) |
| Edge | [youtube-subscription-organizer-edge.zip](packages/youtube-subscription-organizer-edge.zip) |
| Brave | [youtube-subscription-organizer-brave.zip](packages/youtube-subscription-organizer-brave.zip) |
| Opera | [youtube-subscription-organizer-opera.zip](packages/youtube-subscription-organizer-opera.zip) |
| Vivaldi | [youtube-subscription-organizer-vivaldi.zip](packages/youtube-subscription-organizer-vivaldi.zip) |
| Firefox (140 or later) | [youtube-subscription-organizer-firefox.zip](packages/youtube-subscription-organizer-firefox.zip) |

You can also download them from the [Releases](../../releases) page.

### Chrome, Edge, Brave, Opera or Vivaldi

1. Download the zip with your browser's name, for example **youtube-subscription-organizer-chrome.zip**.
2. Unzip it somewhere permanent, for example `Documents\youtube-organizer`.
   The browser runs the extension from this folder, so don't delete or move it later.
3. Open the extensions page by typing this in the address bar and pressing Enter:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
   - Opera: `opera://extensions`
   - Vivaldi: `vivaldi://extensions`
4. Turn on **Developer mode** (a switch at the top right, or on the left in Edge).
5. Click **Load unpacked** and choose the folder that contains `manifest.json`.
6. Click the puzzle-piece icon in the toolbar and pin **YouTube Subscription Organizer**.

The organizer page opens. Then open YouTube (signed in) or refresh a YouTube tab that was
already open: your subscriptions are read and all of them start in **Ungrouped**.

### Firefox (version 140 or later)

Firefox only keeps extensions permanently if Mozilla has signed them.

**Quick try (until you close Firefox):**
1. Download **youtube-subscription-organizer-firefox.zip**. Don't unzip it.
2. Type `about:debugging#/runtime/this-firefox` in the address bar and press Enter.
3. Click **Load Temporary Add-on…** and choose the zip file.
4. In `about:addons` > YouTube Subscription Organizer > **Permissions**, turn on access to
   **www.youtube.com**. Firefox asks for this separately.

**Keep it permanently (free):** sign in at [addons.mozilla.org/developers](https://addons.mozilla.org/developers/),
choose **Submit a New Add-on** > **On your own**, upload the zip, and open the signed `.xpi`
file Mozilla gives you.

### Updating later

Replace the files in the folder with the new ones and click the reload arrow on the extension
in the extensions page. Don't remove the extension first: removing it deletes your folders
from this computer (save a backup first if you want to be safe).

## Using it

1. **Make folders:** click **New folder** at the bottom of the sidebar section, type a name and
   press Enter. Point at a folder to see its buttons: **+** makes a folder inside it, the pencil
   renames it, the bin deletes it (its channels move up a level; nothing is unsubscribed).
2. **Sort channels:** drag them from **Ungrouped** onto folders. Hovering a closed folder while
   dragging opens it.
   - Drop on the **middle** of a folder: goes inside it.
   - Drop on the **top or bottom edge** of a folder: a folder goes above or below it.
   - Drop **between channels**: puts a channel in that exact spot.
   - You can also drag a video, or a channel's name or picture, from anywhere on YouTube onto a
     folder, or right-click it and choose **Move channel to folder**.
3. **Lots of channels:** the organizer (the folder button in YouTube's top bar, the arrow
   button next to **Folders**, or the toolbar icon) has more room, search, auto-sort, and multi-select (Ctrl-click, Cmd-click on a Mac, or
   Shift-click), plus **Sort A to Z** on each folder.
4. **Watch one folder:** click a folder's name. The Subscriptions feed opens showing only that
   folder's videos. Use the **Folder** picker above the feed to switch, or **Show all**.
   The choice stays until you change it.

Your subscriptions are read again every few hours while you use YouTube, or whenever you click
the ↻ button. A channel you unsubscribe from is shown crossed out in its folder; the organizer
page has a button to take those out.

## Good to know

- YouTube has no official way for extensions to list your subscriptions, so the extension reads
  the same data YouTube's own "All subscriptions" page uses. If YouTube changes that page, reading
  may stop working until the extension is updated; your folders stay safe meanwhile.
- The sidebar section shows when YouTube's full sidebar is open (the ☰ button at the top left).
  On a video page the sidebar is closed by default; open it with ☰ to drag a channel into a folder.
- The feed filter hides videos as YouTube loads them. When a folder has few new videos, YouTube
  keeps loading older ones to fill the page.
- Channel names and pictures are kept on each computer; only the folders sync. On a new computer,
  names appear once YouTube has been opened there.

## For developers

The files in this repository are the version for Chrome, Edge, Brave, Opera and Vivaldi, and can be loaded unpacked as they are.

```
node tools/build.mjs        # makes dist/<browser>/ and one zip per browser in packages/ (Node.js 18+, nothing to install)
npm install && npm test     # automated checks (jsdom is only needed for the tests)
node tools/make-icons.mjs   # redraws the icons
```

Run the build after every change and commit the new zips.

| File | What it is |
|---|---|
| `manifest.json` | what the extension is and what it may access (Chrome, Edge, Brave, Opera, Vivaldi version) |
| `lib/tree.js` | the folder tree: moving, nesting, counts, repairs, backups |
| `lib/ytparse.js` | reading YouTube's subscription data and channel links |
| `lib/store.js` | saving, and syncing to other computers in pieces |
| `lib/autosort.js` | auto-sort: suggests a folder for each channel |
| `ui/organizer.js`, `ui/organizer.css` | the full organizer, used on YouTube and as its own page |
| `ui/tree-view.js`, `ui/tree-view.css` | the folder tree you see, with drag and drop (sidebar and organizer page) |
| `content/content.js` | the sidebar section, the feed filter and keeping the subscription list fresh |
| `content/bridge.js` | runs inside YouTube's page to read the subscription list |
| `manager/` | the organizer page |
| `popup/` | the window from the toolbar icon |
| `background.js` | opens the organizer page, reads subscriptions when no YouTube tab is open |
| `tests/` | automated checks on stand-in YouTube data and a stand-in YouTube page (made-up channels) |
| `packages/` | ready-to-install zips, one per browser |
