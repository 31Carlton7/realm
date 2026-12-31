import { BrandArt } from "./BrandArt";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  CubeIcon, Briefcase01Icon, MortarboardIcon, Home01Icon, ChatIcon, GlobeIcon,
  File01Icon, BrainIcon, LayoutGridIcon,
  Search01Icon, PinIcon, PinOffIcon, ArrowLeft01Icon, ArrowRight01Icon,
  Tick01Icon, PencilEdit02Icon, Sun03Icon, Moon02Icon, RefreshIcon,
  SentIcon, StopIcon, SparklesIcon, ArrowDown01Icon, ArrowUp01Icon, ArrowDown02Icon, ArrowUp02Icon, ArrowRight02Icon, CheckmarkCircle02Icon, CancelCircleIcon,
  Alert02Icon, BotIcon, Wrench01Icon, Bug01Icon, CodeIcon, IdeaIcon, Attachment01Icon, Image01Icon,
  GitBranchIcon, GitCompareIcon, GitCommitIcon, GitPullRequestIcon, LaptopIcon, PlugSocketIcon, Plug01Icon, ConnectIcon, QuoteUpIcon,
  Book02Icon, Download04Icon, ComputerActivityIcon,
  HtmlFile01Icon, Xls01Icon, Mortarboard01Icon, Sorting05Icon,
  // Space icon picker's "Default" section (SPACE_ICONS, packages/contracts/src/presets.ts) — every
  // name there must have a matching key below.
  Rocket01Icon, Book01Icon, Camera01Icon, MusicNote01Icon, Shield01Icon, Flag01Icon, Coffee01Icon, RadioButtonIcon, Target01Icon, Compass01Icon,
  CrownIcon, Calendar01Icon, Clock01Icon, GameController01Icon, PaintBrush01Icon, MagicWand01Icon, Tree01Icon, Building01Icon, ZapIcon, DiamondIcon, FlashIcon, Tick02Icon,
  FireIcon, Leaf01Icon, MountainIcon, FlowerIcon, RainbowIcon, UmbrellaIcon, CloudIcon, AnchorIcon, PuzzleIcon, GiftIcon,
  Award01Icon, BulbIcon, Key01Icon, LockIcon, Notification01Icon, MicOff01Icon, AudioWave01Icon, CallEnd01Icon, HeadphonesIcon, Video01Icon, DiceIcon, Store01Icon,
  House01Icon, PlaneIcon, Train01Icon, BicycleIcon, Globe02Icon, PaintBucketIcon, Pen01Icon, RulerIcon, PenTool01Icon, StartUp01Icon,
  Bookmark01Icon, BookOpen02Icon, FavouriteIcon, HeartbreakIcon, CameraAiIcon, FireworksIcon, DiceFaces01Icon, GameboyIcon, PentagonIcon, MicroscopeIcon,
  Minimize01Icon, LayoutTable01Icon, SidebarLeft01Icon, Archive02Icon, ArchiveArrowUpIcon,
  // Inline media playback (MediaView.tsx), and the rest of the video player's transport (VideoPlayer.tsx).
  PlayIcon, PauseIcon, VolumeHighIcon, VolumeOffIcon, RepeatIcon, PictureInPictureOnIcon, PictureInPictureExitIcon, FullScreenIcon,
  ComputerIcon,
  // The sidebar's switch to its activity reading (SidebarLens.tsx), and a session summary's Usage.
  Pulse01Icon,
  // A machine pane's ⋯ menu: the chord it sends to the guest, and the clipboard it pushes across.
  KeyboardIcon, ClipboardIcon,
  // Hermes Agent's own mark, in this set's hand — see `caduceus` below.
  CaduceusIcon,
  // A session's file browser, laid out as cards (SessionFiles.tsx).
  GridViewIcon,
  // A peek: a session looked at, not opened (the side pane's transient tab, a notification row's eye).
  ViewIcon,
  // An incognito browser tab: its tab's mark, its address bar's word and its blank page.
  IncognitoIcon,
  // Settings' pages, each beside its glyph in the column (settings-index.ts), and the Library's toolbar.
  CpuIcon, DashboardSpeed02Icon, Cursor01Icon, CommandIcon, InboxDownloadIcon, FilterHorizontalIcon, LeftToRightListBulletIcon,
  SquareLockPasswordIcon,
  // The Markdown editor's toolbar.
  TextBoldIcon, TextItalicIcon,
  // The permission ladder's marks (Composer's permission control).
  SecurityCheckIcon, SecurityValidationIcon,
  // A session's Agents tab: one box handing down to two (AgentsTab.tsx).
  HierarchySquare02Icon,
  // The window's two panel toggles: the sidebar on the left, the side pane on the right.
  LayoutLeftIcon, LayoutRightIcon,
  // What a terminal is running, beside its tab's title (terminal-programs.ts in contracts). The
  // language marks are also what a file named in the transcript wears (the renderer's `file-icon.ts`).
  JavaScriptIcon, Typescript01Icon, PythonIcon, GemIcon, JavaIcon, PhpIcon, PackageIcon, ServerStack01Icon, DatabaseIcon,
  // A device's own toolbar (SimulatorBar.tsx): turning it, selecting its elements, its volume down.
  ScreenRotationIcon, CursorRectangleSelection01Icon, VolumeLowIcon,
  // The rest of the kinds of file the transcript names (the renderer's `file-icon.ts`).
  ReactIcon, ThirdBracketSquareIcon, Html5Icon, Css3Icon, SqlIcon, Pdf01Icon, Xml01Icon, Svg01Icon, FileZipIcon, FileScriptIcon,
  // A turn's edits, put back (EditSummary.tsx).
  Undo02Icon, Redo02Icon,
  // A view an MCP server drew (AppView.tsx), as a tab and under its tool call.
  WebDesign01Icon,
  // The media viewer's zoom out, beside `add` for zoom in (components/viewer/ViewerStage.tsx).
  MinusSignIcon, PlusSignIcon, QuoteDownIcon,
  // Teams: the team, its records, a message draft, a run's clock, a report, the social accounts a
  // record names (TeamPages.tsx, ReviewPane.tsx).
  UserAccountIcon, Mail01Icon, Timer01Icon, AlarmClockIcon, Note01Icon, Analytics01Icon,
  TiktokIcon, InstagramIcon, YoutubeIcon,
  // Code review: a request's state, a fold of unchanged lines, a link to copy, a check still running.
  GitMergeIcon, GitPullRequestClosedIcon, GitPullRequestDraftIcon, UnfoldMoreIcon, Link01Icon, Unlink01Icon, Comment01Icon, ViewOffIcon, DashedLineCircleIcon,
  // A row that leaves the app for a page in the browser (Settings ▸ General ▸ About).
  ArrowUpRight01Icon,
  // A turn saved from the scroll track's card (ScrollTrack.tsx), and the Library's list of them: the
  // plain ribbon, which fills when the turn is saved. `bookmark` stays the space icon it already is.
  Bookmark02Icon,
  // The handle a queued message is dragged by, to a new place in the prompter's queue.
  DragDropVerticalIcon,
  // The App pane: a window with a pointer in it, an app Realm runs hidden and you can drive.
  CursorInWindowIcon,
  // Onboarding: the memory a space keeps, and Gemini's mark on its agent card.
  Brain02Icon, GoogleGeminiIcon,
  // Design mode's Type section: letter spacing, and the four text alignments.
  LetterSpacingIcon, TextAlignLeftIcon, TextAlignCenterIcon, TextAlignRightIcon, TextAlignJustifyLeftIcon,
  // Boards (panes/canvas/): every glyph a board draws now or in a later piece, added here once.
  FitToScreenIcon, ZoomInAreaIcon, ZoomOutAreaIcon, Layers02Icon, LiveStreaming02Icon, SleepingIcon, LibraryIcon,
  // A session title's menu: Share's tray, and Move to project's folder handing out.
  Share08Icon, FolderExportIcon,
} from "#hugeicons";
import {
  Add01Icon, AlertCircleIcon, ArchiveIcon, ArrowUpDownIcon, ArrowExpand01Icon, BookOpen01Icon, BrowserIcon, BubbleChatIcon,
  Cancel01Icon, ChatGptIcon, ClaudeIcon, ComputerTerminal01Icon, Copy01Icon, CursorMagicSelection02Icon, DashboardSpeed01Icon, Database01Icon,
  Delete02Icon, Download01Icon, FileCodeIcon, SquareRoundCornerIcon, Folder01Icon, GitForkIcon, Home09Icon,
  InformationCircleIcon, Layers01Icon, LayoutTwoColumnIcon, LayoutTwoRowIcon, ListViewIcon, Mic01Icon,
  MoreHorizontalIcon, RamMemoryIcon, Settings01Icon, ShieldCheckIcon, SmartPhone01Icon,
  SourceCodeIcon, StarIcon, Target02Icon, Task01Icon, TestTube01Icon,
  ThumbsDownIcon, ThumbsUpIcon, UserCircleIcon, UserAdd01Icon, UserGroupIcon, UserIcon, FolderAddIcon, CloudUploadIcon, Calendar03Icon,
  // Settings ▸ Memory's note and closed folder, the 4.x drawings the mockup uses.
  Note02Icon, Folder02Icon,
  // Settings ▸ Passwords' empty passkeys row.
  FingerPrintIcon,
} from "#hugeicons-v4";
import { GoBackward10SecIcon, GoForward10SecIcon } from "#hugeicons-v4";
import { PencilEdit01Icon } from "#hugeicons-v4";
import { HighlighterIcon, ArrowMoveUpRightIcon, SquareIcon, TextIcon } from "#hugeicons-v4";
import * as solidRounded from "#hugeicons-solid";
import * as solidRoundedV4 from "#hugeicons-solid-v4";
import type { IconSvgElement } from "@hugeicons/react";
import { brandMarks, isBrandName, type BrandName } from "./brand-icons";

/* Two shields the pack does not draw — one asking, one warning — made of its own parts: Shield01's
   outline (the one SecurityCheck draws its tick inside), with HelpCircle's question mark and
   AlertCircle's exclamation scaled into the interior the tick occupies. Same stroke, same caps, same
   grid, so the three permission marks read as one family rather than two packs and a drawing. */
const interior = (d: string, key: string) =>
  ["path", { d, stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", strokeWidth: "1.5", key }] as const;
const ShieldQuestionIcon: IconSvgElement = [
  Shield01Icon[0]!,
  interior("M10 9C10 7.89543 10.8954 7 12 7C13.1046 7 14 7.89543 14 9C14 9.6855 13.6551 10.2905 13.1294 10.6509C12.5826 11.0255 12 11.5373 12 12.2", "1"),
  interior("M12 15H12.0072", "2"),
];
const ShieldAlertIcon: IconSvgElement = [
  Shield01Icon[0]!,
  interior("M12 7.5V11.5", "1"),
  interior("M12 14.4883V14.4983", "2"),
];

export const icons = {
  add: Add01Icon, close: Cancel01Icon, folder: Folder01Icon, cube: CubeIcon, briefcase: Briefcase01Icon, cap: MortarboardIcon,
  home: Home01Icon, "home-09": Home09Icon, user: UserIcon, terminal: ComputerTerminal01Icon, browser: GlobeIcon, simulator: SmartPhone01Icon,
  artifact: File01Icon, documents: File01Icon, context: BrainIcon, layout: LayoutGridIcon, settings: Settings01Icon, more: MoreHorizontalIcon,
  sidebar: SidebarLeft01Icon,
  session: ChatIcon, search: Search01Icon, pin: PinIcon, unpin: PinOffIcon, chevronLeft: ArrowLeft01Icon, chevronRight: ArrowRight01Icon,
  check: Tick01Icon, trash: Delete02Icon, edit: PencilEdit02Icon, sun: Sun03Icon, moon: Moon02Icon,
  send: SentIcon, stop: StopIcon, sparkles: SparklesIcon, chevronDown: ArrowDown01Icon, chevronUp: ArrowUp01Icon, arrowDown: ArrowDown02Icon, arrowUp: ArrowUp02Icon,
  // A branch merging into another (Code review's head → base), the pair's own shaft and head.
  arrowRight: ArrowRight02Icon,
  checkCircle: CheckmarkCircle02Icon, errorCircle: CancelCircleIcon, alert: Alert02Icon, bot: BotIcon, tool: Wrench01Icon, bug: Bug01Icon, testTube: TestTube01Icon, code: CodeIcon, idea: IdeaIcon,
  /* Hermes Agent's glyph (AGENT_META), and the one agent here whose mark is NOT vendored into
     brand-icons.ts. Nous Research publishes no vector for it: the docs site's favicon is the
     Unicode ⚕ set as text and the README titles it with ☤, so there is no path data to lift and
     drawing one would be inventing a mark rather than reproducing one. The staff is what the
     vendor is pointing at, so this set's own caduceus says the same thing in the app's hand — a
     familiar symbol over a new illustration, and honest about which it is. */
  caduceus: CaduceusIcon,
  copy: Copy01Icon, plan: Task01Icon, attach: Attachment01Icon, image: Image01Icon, reload: RefreshIcon,
  /* The opening quotation mark, for quoting a passage of the transcript into the prompter. The
     leading mark rather than `QuoteDown`: it is the one a reader sees at the START of a quotation,
     and the pair reads as punctuation rather than as an apostrophe only in that orientation. */
  quote: QuoteUpIcon,
  thumbsUp: ThumbsUpIcon, thumbsDown: ThumbsDownIcon, info: InformationCircleIcon,
  branch: GitBranchIcon, diff: GitCompareIcon, commit: GitCommitIcon, pullRequest: GitPullRequestIcon,
  splitRight: LayoutTwoColumnIcon, splitDown: LayoutTwoRowIcon,
  /* Pane focus (zoom one pane to the whole host) and its inverse; `group` is a pane group's tab.
     Focus is the two-arrow diagonal — the corner-to-corner expand every window control in every OS
     draws. The pack's `Maximize01` is a PINCH GESTURE: a hand with a thumb and finger and two small
     arrows, which at 14px is a smudge that says nothing about what the button does. */
  focusPane: ArrowExpand01Icon, unfocusPane: Minimize01Icon, group: LayoutTable01Icon,
  // The same glyph under the name a document is looking for. A plan card opening its full text is
  // not focusing a pane, and a call site should not have to borrow the pane system's word for it.
  expand: ArrowExpand01Icon,
  back10: GoBackward10SecIcon, forward10: GoForward10SecIcon,
  play: PlayIcon, pause: PauseIcon, volumeOn: VolumeHighIcon, volumeOff: VolumeOffIcon,
  // The video player's loop, picture in picture and full screen; leaving full screen is the pane
  // focus's own inward mark, the gesture every window control draws for it.
  loop: RepeatIcon, pip: PictureInPictureOnIcon, pipExit: PictureInPictureExitIcon, fullscreen: FullScreenIcon, exitFullscreen: Minimize01Icon,
  // Two rings: the record mark, as iOS's own Screen Recording control draws it — not a radio button here.
  record: RadioButtonIcon,
  // Same glyph as `group`, under the name a spreadsheet is actually looking for — a document's
  // icon should not have to borrow the pane system's vocabulary to find a table.
  table: LayoutTable01Icon,
  /* Four separate tiles: the view-as-icons mark every file browser draws. Not `layout`, which is one
     square quartered by two rules — at 12px that reads as a single box, and it already stands for
     "All spaces…" and the simulator's element overlay. */
  grid: GridViewIcon,
  libraryBook: Book02Icon, libraryDocument: File01Icon, libraryPdf: Pdf01Icon, libraryHtml: HtmlFile01Icon,
  librarySheet: Xls01Icon, libraryGuide: Mortarboard01Icon,
  librarySort: Sorting05Icon,
  folderAdd: FolderAddIcon, cloudUpload: CloudUploadIcon, calendarDay: Calendar03Icon, userCircle: UserCircleIcon,
  /* An eye: a session LOOKED AT rather than opened. On the peek's tab it stands where the kind's
     glyph does, which is what marks the tab as one that will not stay. */
  peek: ViewIcon,
  incognito: IncognitoIcon,
  laptop: LaptopIcon, plug: PlugSocketIcon, download: Download04Icon,
  /* A trace, not a bar chart: `Activity01` and its siblings draw the line inside a framed box, and
     at 14px beside the sidebar toggle the frame is most of what survives — two glyphs that read as
     two panels. The bare pulse says "things happening" at that size. */
  activity: Pulse01Icon,
  keyboard: KeyboardIcon, clipboard: ClipboardIcon,
  // Shelve a sidebar row / take it back off the shelf. The pair is directional on purpose — the same
  // box, with the restore glyph lifting out of it — so the hover button reads as a toggle.
  archive: Archive02Icon, unarchive: ArchiveArrowUpIcon,
  // Space icon picker's "Default" section — one entry per SPACE_ICONS name (packages/contracts/src/presets.ts).
  rocket: Rocket01Icon, star: StarIcon, book: Book01Icon, camera: Camera01Icon, musicNote: MusicNote01Icon,
  shield: Shield01Icon, flag: Flag01Icon, coffee: Coffee01Icon, target: Target01Icon, compass: Compass01Icon,
  crown: CrownIcon, calendar: Calendar01Icon, clock: Clock01Icon, gameController: GameController01Icon, paintBrush: PaintBrush01Icon,
  magicWand: MagicWand01Icon, tree: Tree01Icon, building: Building01Icon, zap: ZapIcon, flash: FlashIcon, check02: Tick02Icon, diamond: DiamondIcon,
  fire: FireIcon, leaf: Leaf01Icon, mountain: MountainIcon, flower: FlowerIcon, rainbow: RainbowIcon,
  umbrella: UmbrellaIcon, cloud: CloudIcon, anchor: AnchorIcon, puzzle: PuzzleIcon, gift: GiftIcon,
  trophy: Award01Icon, lightbulb: BulbIcon, key: Key01Icon, lock: LockIcon, bell: Notification01Icon,
  mic: Mic01Icon, micOff: MicOff01Icon, voiceWave: AudioWave01Icon, callEnd: CallEnd01Icon, headphones: HeadphonesIcon, video: Video01Icon, dice: DiceIcon, store: Store01Icon,
  house: House01Icon, plane: PlaneIcon, train: Train01Icon, bike: BicycleIcon, globe2: Globe02Icon,
  paintBucket: PaintBucketIcon, pen: Pen01Icon, ruler: RulerIcon, penTool: PenTool01Icon, startUp: StartUp01Icon,
  bookmark: Bookmark01Icon, bookOpen2: BookOpen02Icon, heart: FavouriteIcon, heartbreak: HeartbreakIcon, cameraAi: CameraAiIcon,
  fireworks: FireworksIcon, diceFaces: DiceFaces01Icon, gameboy: GameboyIcon, pentagon: PentagonIcon, microscope: MicroscopeIcon,
  // Item-kind keyed (ItemList/PanelBar render `Icon name={item.kind}`): the space page (Plan 12 W3)
  // and the sidebar destinations (W4).
  "space-page": Home01Icon,
  "library-page": BookOpen01Icon, "book-02": Book02Icon,
  /* A session's Outputs tab is the Library narrowed to that session, so it wears the Library's book. */
  outputs: Book02Icon,
  "connections-page": PlugSocketIcon, "plug-01": Plug01Icon,
  /* The rail's Connections: two plugs pushed into each other, a wire out of each end. */
  connect: ConnectIcon,
  /* Code review: the pull-request mark Codex and GitHub both draw — two commits on a line and the
     arrow bringing a third across — in this set's own stroke, so it sits in the rail at its weight. */
  "code-review-page": GitPullRequestIcon,
  /* A pull request's own tab, beside the session that shipped it: the same mark as the page. */
  "pull-request": GitPullRequestIcon,
  "settings-page": Settings01Icon,
  "profile-page": UserIcon,
  "schedules-page": Clock01Icon,
  /* A session's own sub-agents: one box handing work down to two — the tree under one session,
     which is the thing the shape says. */
  agents: HierarchySquare02Icon,
  /* A window with a layout drawn in it: an interface somebody else made. Not `browser`'s globe, which
     is a page anywhere on the web, and not `layout`, which is Realm arranging its own panes. */
  "app-view": WebDesign01Icon,
  /* A face in a circle, set apart from `profile-page`'s bare figure: the profile is a scope (its
     skills, connections and memory), and this page is the person. */
  "you-page": UserCircleIcon,
  /* A monitor on a stand, and deliberately not `laptop`, which is taken and means THIS Mac — the one
     Realm is running on, in the computer-use surfaces. A machine is a screen somewhere else. */
  machine: ComputerIcon,
  /* The App pane: a window with the pointer in it, an app running hidden that the pane shows and
     drives. Not `app-view`'s layout, which is a drawing an MCP server sent. */
  viewer: CursorInWindowIcon,
  /* A teammate's computer is THIS Mac, where its sessions run: the laptop the computer-use surfaces
     already mean that by. */
  computer: LaptopIcon,
  /* Settings' pages, as the column lists them. An engine is the CLI a session runs on, so a chip; what
     it costs is a gauge, the meter Codex puts beside its own usage page; an agent driving this Mac's
     apps is the plain arrow it moves (the pack's `CursorPointer` rings the arrow with a filled ripple
     that is a blob at 16px) — named `pointer`, because `cursor` is the Cursor editor's brand mark and a
     brand name wins the lookup; shortcuts are the ⌘ every Mac menu prints beside them — the pack's
     `Keyboard` is a face at row size; and an import is the tray things arrive in. */
  cpu: CpuIcon, gauge: DashboardSpeed02Icon, pointer: Cursor01Icon, command: CommandIcon, inboxDownload: InboxDownloadIcon,
  /* What Realm holds in this Mac's RAM: the Mac with its pulse, beside the engines' chip and the spend's
     gauge. Neither pack draws a memory module, and `context` is already Memory — what agents remember. */
  ram: ComputerActivityIcon,
  /* A saved password's mark: a padlock. `lock` is the pack's round keyhole, which at 16px is a circle
     with a dot — and it stays as it is, because it is a space icon people have already picked. */
  padlock: SquareLockPasswordIcon,
  /* The Library's toolbar: the narrowing a filter menu does, and the view as rows beside `grid`'s
     view as tiles — the pair every file browser draws. */
  filter: FilterHorizontalIcon, list: LeftToRightListBulletIcon,
  /* The Markdown editor's two marks for emphasis, the letters every editor's toolbar draws. */
  bold: TextBoldIcon, italic: TextItalicIcon,
  /* How freely a session's agent may act, as the prompter's permission control draws it: a shield
     that asks (Ask each time), one that has already said yes (Accept edits), and one that warns
     (Full access) — the rung that takes the gate away is the one whose mark says so. */
  shieldQuestion: ShieldQuestionIcon, shieldCheck: SecurityCheckIcon, shieldValidated: SecurityValidationIcon, shieldAlert: ShieldAlertIcon,
  /* The window's panel toggles, as Codex and every Mac editor draw them: a window with the panel
     ruled off at its side. `sidebar` is the older glyph with list rows drawn in the panel — at 14px
     beside the traffic lights the rows were a smudge, and the bare rule is the cleaner mark. */
  panelLeft: LayoutLeftIcon, panelRight: LayoutRightIcon,
  /* What a terminal's foreground program is, when it is a tool rather than an agent (an agent wears
     its vendor's mark). The language for a runtime — node is the JS square, deno the TS one, Ruby a
     gem — and the job for the rest: a package manager is a parcel, which is also what a dev server
     started through one wears, and a container runtime is the server stack it stands for. */
  javascript: JavaScriptIcon, typescript: Typescript01Icon, python: PythonIcon, gem: GemIcon, java: JavaIcon, php: PhpIcon,
  package: PackageIcon, serverStack: ServerStack01Icon, database: DatabaseIcon,
  /* A device's own controls. Rotate is a phone turning between two arrows — the `reload` arrow it wore
     says "load again". The elements overlay is a selection drawn over the screen, the pointer in a
     dashed box. Volume down is the speaker with one wave: the struck-through one it borrowed from
     playback says mute, which is a different button. */
  rotate: ScreenRotationIcon, select: CursorRectangleSelection01Icon, volumeLow: VolumeLowIcon,
  /* What kind of file a path names, where the pack draws it: a language's own badge (the TS and JS
     squares Codex marks its file links with are the terminal's `typescript` and `javascript` above;
     `{ }` for JSON, the HTML and CSS shields), the format's letters in a page for the rest, and a page
     with `< >` on it for source the pack has no mark for. */
  fileReact: ReactIcon, fileJson: ThirdBracketSquareIcon, fileHtml: Html5Icon, fileCss: Css3Icon, fileSql: SqlIcon,
  filePdf: Pdf01Icon, fileXml: Xml01Icon, fileSvg: Svg01Icon, fileZip: FileZipIcon, fileCode: FileScriptIcon,
  /* The open arc turning back — the mark Codex sets beside its own Undo, and what every editor draws
     for it. Not `reload`, whose closed circle means "again", which is the opposite. */
  undo: Undo02Icon, redo: Redo02Icon,
  /* A picture's zoom out, the plain bar beside the plain plus — the pair every image viewer's −/+
     is, which a magnifier holding either sign only restates at a size where the sign is a speck. */
  minus: MinusSignIcon, plus: PlusSignIcon,
  /* The formatting bar's quote: the mockup draws the closing pair, unlike the transcript's `quote`. */
  quoteDown: QuoteDownIcon,
  /* A pull request's other states beside `pullRequest` (open): merged, closed unmerged, and a draft —
     the marks GitHub draws for each, so the state reads by shape before its word. */
  merged: GitMergeIcon, prClosed: GitPullRequestClosedIcon, prDraft: GitPullRequestDraftIcon,
  /* Lines a diff folded away, opened in place: the two chevrons pulling apart. */
  unfold: UnfoldMoreIcon,
  link: Link01Icon, unlink: Unlink01Icon, comment: Comment01Icon, hide: ViewOffIcon,
  external: ArrowUpRight01Icon, markup: PencilEdit01Icon, tick2: Tick02Icon,
  highlighter: HighlighterIcon, markArrow: ArrowMoveUpRightIcon, markBox: SquareIcon, markText: TextIcon,
  /* A check still running: the circle not yet drawn closed. */
  pending: DashedLineCircleIcon,
  /* The plain ribbon, outlined until the turn is saved and filled once it is (the model picker's star
     does the same). Bookmark01's band across the top would read as a second, ruled-off control. */
  saved: Bookmark02Icon,
  grip: DragDropVerticalIcon,
  /* Teams. Review is the tray work arrives in for a yes — the import tray, since that is what it is;
     a team is its people, and its records are each a person's card. A role itself never wears a glyph:
     it is its Realmite. */
  review: InboxDownloadIcon, team: UserGroupIcon, userAdd: UserAdd01Icon, records: UserAccountIcon, mail: Mail01Icon, timer: Timer01Icon,
  alarm: AlarmClockIcon, note: Note01Icon, note02: Note02Icon, folder02: Folder02Icon, report: Analytics01Icon,
  tiktok: TiktokIcon, instagram: InstagramIcon, youtube: YoutubeIcon,
  targetOutline: Target02Icon, designPick: CursorMagicSelection02Icon, squareRoundCorner: SquareRoundCornerIcon,
  letterSpacing: LetterSpacingIcon, alignLeft: TextAlignLeftIcon, alignCenter: TextAlignCenterIcon, alignRight: TextAlignRightIcon, alignJustify: TextAlignJustifyLeftIcon,
  browserWindow: BrowserIcon, chat: BubbleChatIcon, fork: GitForkIcon,
  // The session title's menu, one per row that has no glyph of its own yet.
  share: Share08Icon, moveToProject: FolderExportIcon, markUnread: ViewIcon, section: LeftToRightListBulletIcon, newWindow: BrowserIcon, sourceCode: SourceCodeIcon,
  listView: ListViewIcon,
  settingsUsage: DashboardSpeed01Icon, settingsRam: RamMemoryIcon, settingsStorage: Database01Icon,
  settingsImport: Download01Icon, fingerprint: FingerPrintIcon, settingsArchived: ArchiveIcon,
  arrowUpDown: ArrowUpDownIcon, chatGpt: ChatGptIcon, claudeStroke: ClaudeIcon, toolLayers: Layers01Icon, delegationSecurity: ShieldCheckIcon, alertCircle: AlertCircleIcon, transcriptFileCode: FileCodeIcon,
  brain02: Brain02Icon, geminiStroke: GoogleGeminiIcon,
  /* Boards. The board is the mockup's grid; its tools are the select pointer and the hand that pans,
     then the kinds of card. A variant is a copy laid over another, a live frame streams, a frame put
     to sleep has stopped, and a library is the shelf of components a board draws on. */
  board: GridViewIcon, boardSelect: Cursor01Icon, boardHand: DragDropVerticalIcon,
  boardScreen: BrowserIcon, boardNote: Note01Icon, boardImage: Image01Icon, boardComment: Comment01Icon,
  boardFit: FitToScreenIcon, boardZoomIn: ZoomInAreaIcon, boardZoomOut: ZoomOutAreaIcon,
  boardVariants: Layers02Icon, boardLive: LiveStreaming02Icon, boardSleeping: SleepingIcon,
  boardSimulator: SmartPhone01Icon, boardLibrary: LibraryIcon,
} as const;
/* The Solid Standard glyph a space's tile holds (design.md, Icons): one entry per SPACE_ICONS name and
   the defaults, under the same names as `icons`. The names `icons` takes from 4.4.0 take their solid
   from 4.4.0 too, so the filled shape is the outline's. */
export const solidIcons = {
  cube: solidRounded.CubeIcon, package: solidRounded.PackageIcon,
  "home-09": solidRoundedV4.Home09Icon, user: solidRoundedV4.UserIcon, folder: solidRoundedV4.Folder01Icon,
  terminal: solidRoundedV4.ComputerTerminal01Icon, star: solidRoundedV4.StarIcon, mic: solidRoundedV4.Mic01Icon,
  briefcase: solidRounded.Briefcase01Icon, cap: solidRounded.MortarboardIcon, home: solidRounded.Home01Icon,
  browser: solidRounded.GlobeIcon, session: solidRounded.ChatIcon, artifact: solidRounded.File01Icon,
  context: solidRounded.BrainIcon, layout: solidRounded.LayoutGridIcon,
  rocket: solidRounded.Rocket01Icon, book: solidRounded.Book01Icon, camera: solidRounded.Camera01Icon, musicNote: solidRounded.MusicNote01Icon,
  shield: solidRounded.Shield01Icon, flag: solidRounded.Flag01Icon, coffee: solidRounded.Coffee01Icon, target: solidRounded.Target01Icon, compass: solidRounded.Compass01Icon,
  crown: solidRounded.CrownIcon, calendar: solidRounded.Calendar01Icon, clock: solidRounded.Clock01Icon, gameController: solidRounded.GameController01Icon, paintBrush: solidRounded.PaintBrush01Icon,
  magicWand: solidRounded.MagicWand01Icon, tree: solidRounded.Tree01Icon, building: solidRounded.Building01Icon, zap: solidRounded.ZapIcon, diamond: solidRounded.DiamondIcon,
  fire: solidRounded.FireIcon, leaf: solidRounded.Leaf01Icon, mountain: solidRounded.MountainIcon, flower: solidRounded.FlowerIcon, rainbow: solidRounded.RainbowIcon,
  umbrella: solidRounded.UmbrellaIcon, cloud: solidRounded.CloudIcon, anchor: solidRounded.AnchorIcon, puzzle: solidRounded.PuzzleIcon, gift: solidRounded.GiftIcon,
  trophy: solidRounded.Award01Icon, lightbulb: solidRounded.BulbIcon, key: solidRounded.Key01Icon, lock: solidRounded.LockIcon, bell: solidRounded.Notification01Icon,
  headphones: solidRounded.HeadphonesIcon, video: solidRounded.Video01Icon, dice: solidRounded.DiceIcon, store: solidRounded.Store01Icon,
  house: solidRounded.House01Icon, plane: solidRounded.PlaneIcon, train: solidRounded.Train01Icon, bike: solidRounded.BicycleIcon, globe2: solidRounded.Globe02Icon,
  paintBucket: solidRounded.PaintBucketIcon, pen: solidRounded.Pen01Icon, ruler: solidRounded.RulerIcon, penTool: solidRounded.PenTool01Icon, startUp: solidRounded.StartUp01Icon,
  bookmark: solidRounded.Bookmark01Icon, bookOpen2: solidRounded.BookOpen02Icon, heart: solidRounded.FavouriteIcon, heartbreak: solidRounded.HeartbreakIcon, cameraAi: solidRounded.CameraAiIcon,
  fireworks: solidRounded.FireworksIcon, diceFaces: solidRounded.DiceFaces01Icon, gameboy: solidRounded.GameboyIcon, pentagon: solidRounded.PentagonIcon, microscope: solidRounded.MicroscopeIcon,
} satisfies Partial<Record<keyof typeof icons, IconSvgElement>>;
/** Hugeicons names plus the vendored provider marks — one namespace, so callers (and `AGENT_META`)
 *  never have to know which pack a glyph came from. */
export type IconName = keyof typeof icons | BrandName;
export function isIconName(x: string): x is IconName {
  return Object.prototype.hasOwnProperty.call(icons, x) || isBrandName(x);
}

/**
 * The size ladder. `size` is a free number, so the only thing stopping 21 call sites from drifting
 * to 21 values is this list — pick the rung whose ROLE matches, never the one that happens to look
 * right in one place. Rungs are 2px apart because 1px apart is not a difference a reader can see:
 * two controls in one 22px box at 12 and 13 read as a mistake, not as a distinction.
 *
 *   20  card     the glyph IS the card's subject, at card scale (.space-card)
 *   18  tile     the glyph IS the tile's subject (.pinned-grid .tile)
 *   16  row      what a row or a strip square IS — item kind, destination, space, profile
 *   14  control  a button's verb (.icon-btn, .sb-toggle, .panel-bar) and a field's leading glyph
 *   12  inline   inside a box of 22px or less (.item-close, .item-shelf), or leading text at 12.5px
 *
 * Role, not local font size: the overview's filter field sets 15px text and the sidebar's search
 * 13px, and both take the 14 rung, because in both the glyph is the affordance and not the content.
 */
export function Icon({ name, size = 16, className, colored = false, solid = false }: { name: IconName | (string & {}); size?: number; className?: string;
  /** Render a brand mark in its vendor's declared colour instead of `currentColor`. Only marks that
   *  declare one change (Claude, Gemini); the rest — and every non-brand glyph — ignore the flag. */
  colored?: boolean;
  /** Draw the Solid Standard glyph where the name has one (`solidIcons`), as a space's tile does. */
  solid?: boolean }) {
  // Brand marks are filled paths, not strokes, so they cannot ride HugeiconsIcon's stroke
  // rendering — but they stay inside this one component and this one name map (§7 allows the agent
  // glyph; everything else is still the Hugeicons stroke-standard set).
  if (isBrandName(name)) {
    const mark = brandMarks[name];
    const brandColor = name === "claude" ? "var(--claude, #d97757)"
      : name === "openai" ? "var(--codex, #10a37f)" : "color" in mark ? mark.color : undefined;
    const fill = colored ? brandColor ?? "currentColor" : "currentColor";
    const paths: readonly string[] = typeof mark.d === "string" ? [mark.d] : mark.d;
    const viewBox = ("viewBox" in mark && mark.viewBox) || "0 0 24 24";
    /* `size` is the glyph's HEIGHT, and the width follows the mark's own aspect.
       Most marks are square and this changes nothing. A WORDMARK is not — E2B publishes "E2B" at
       104×30 — and forcing one into a square box letterboxes it to a third of the rung, which is the
       difference between a logo and a smudge. The rung has always meant "how tall is this glyph in
       this row"; only the square marks let the two readings look identical. */
    const [, , vbW = 24, vbH = 24] = viewBox.split(/[\s,]+/).map(Number);
    const width = vbH > 0 ? Math.round(size * (vbW / vbH)) : size;
    if (colored && "art" in mark) return <BrandArt name={name} mark={mark} art={mark.art} width={width} height={size} viewBox={viewBox} className={className} />;
    return (
      // Decorative like the rest of the set: every mark sits beside text that already names the
      // agent, so announcing "Anthropic" again would only add noise. `data-brand` is the test and
      // CSS hook.
      <svg className={className} data-brand={name} width={width} height={size} viewBox={viewBox}
        xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
        {paths.map((d, i) => <path key={i} d={d} fill={(colored && "fills" in mark && mark.fills[i]) || fill} fillRule={"evenOdd" in mark ? "evenodd" : undefined} />)}
      </svg>
    );
  }
  const icon = solid && Object.prototype.hasOwnProperty.call(solidIcons, name) ? solidIcons[name as keyof typeof solidIcons]
    : Object.prototype.hasOwnProperty.call(icons, name) ? icons[name as keyof typeof icons] : icons.folder;
  return <HugeiconsIcon icon={icon} size={size} className={className} aria-hidden="true" />;
}

/**
 * The glyph `Icon` draws, as markup — for the one renderer that writes HTML rather than React:
 * assistant markdown, where a file the agent names is drawn as a link wearing its file type's mark.
 * Both renderers use the stroke data in the glyph's 24-unit viewBox.
 * Stroke glyphs only; a brand mark has its own string form beside it (`brandMarks`).
 */
export function iconSvg(name: IconName | (string & {}), size: number, className = ""): string {
  const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  // The same fallback `Icon` takes for a name it does not hold.
  const icon = Object.prototype.hasOwnProperty.call(icons, name) ? icons[name as keyof typeof icons] : icons.folder;
  const parts = icon.map(([tag, attrs]) => {
    const list = Object.entries(attrs).filter(([k]) => k !== "key")
      .map(([k, v]) => `${kebab(k)}="${String(v)}"`);
    return `<${tag} ${list.join(" ")}/>`;
  });
  return `<svg class="${className}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">${parts.join("")}</svg>`;
}
