- **Reloading after opening a GitHub project on an iPhone or iPad.** Folders in
  browser storage are now remembered by path instead of by a
  `FileSystemDirectoryHandle` in IndexedDB, which WebKit does not reliably
  support. If the page crashes within 15 seconds of opening a project, the next
  start holds that project back and offers to open it again, instead of crashing
  on every visit. 3-D views also release their WebGL context as soon as they
  close.
