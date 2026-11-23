// SELECTOR REGISTRY: the ONLY place that knows Construct's editor DOM.
// Every entry notes the release it was verified on. When Construct changes its DOM,
// fix it here and update docs/RESEARCH.md. Never put editor selectors anywhere else.

export const VERIFIED_ON = "r506.4";

export const SEL = {
  // --- account / app chrome (r506.4) ---
  accountName: "#userAccountName", // "Guest" or the user's name
  licenseType: "#userLicenseType", // "Free edition", or a licence name
  mainTabbar: "ui-tabbar.main-tabs",
  mainTab: "ui-tabbar.main-tabs ui-tab", // title="Layout: X\nProject: …" | "Event sheet: X\n…"; [active]
  userAccountWrap: "#userAccountWrap", // our collaborator strip is inserted before this
  okDialog: "dialog#okDialog[open]", // generic message box, e.g. "Addon install finished. Restart Construct…" (r506.4)
  openDialog: "dialog[open]", // any modal (welcome tour, sign-in prompts…) (r506.4)
  addonInstallDialog: "dialog#addonConfirmInstallDialog[open]", // "Install Construct 3 addon" [Install] [Cancel] (r506.4)
  inputDialog: "dialog#inputDialog[open]", // text prompt, e.g. "Download a copy: Enter the name of the file…" [OK] [Cancel] (r506.4)
  /** "The project 'X' has unsaved changes. What would you like to do?" [Save & close] [Don't save] [Cancel] (✅ r506.4) */
  unsavedChangesDialog: "dialog#confirmMultipleDialog[open]",
  confirmCheckDialog: "dialog#confirmCheckDialog[open]", // e.g. "Open second project" [Close previous project] [Open both projects] (r506.4)
  // Generic yes/no confirmation, e.g. "Delete layer … Are you sure?" [Delete] [Cancel] (r506.4)
  confirmDialog: "dialog#confirmDialog",
  confirmCancel: "button.cancelConfirmButton",
  confirmOk: "button.confirmButton",
  freeEditionDialog: "dialog#freeEditionLimitDialog", // "Not available in the Free Edition" (e.g. Add subfolder), r506.4
  progressDialog: "dialog#progressDialog[open]", // "Opening..." while a project loads (r506.4)
  // Tilemap bar (r506.4). It shares a tab group with the Layers bar and is only in the DOM while its
  // tab is active; the tab and the pane caption read "Tilemap: <Type> UID <n>" for the selected tilemap.
  tilemapBar: "#tilemapBar",
  tilemapTabTitle: /^Tilemap: (.+) UID (\d+)$/,
  paneTab: "ui-tab",
  tilemapSave: 'ui-toolbar-button[title="Save tilemap to ZIP file"]', // silent download "<Type>_<uid>.zip": .tmx + .png
  tilemapLoad: 'ui-toolbar-button[title="Load tilemap from TMX file"]',
  // "Load Tilemap": map file (.tmx, required), layer dropdown, tile graphics image (required: "Missing
  // image file"), tileset file (optional). Each "Choose a file" clicks a hidden <input type=file>.
  loadTilemapDialog: "dialog#loadTilemapDialog",
  loadTilemapMap: "button.mapButton",
  loadTilemapGraphics: "button.tileGraphicsButton",
  loadTilemapGo: "button.loadButton",
  loadTilemapCancel: "button.cancelButton",
  loadTilemapMapName: ".mapFilename", // shows the chosen file's name
  loadTilemapGraphicsName: ".tileGraphicsFilename",
  paneCaption: ".pane-caption-text",
  undoRedo: '[title="Undo"], [title="Redo"]', // main toolbar (r506.4)
  missingAddonsDialog: "dialog#missingAddonsDialog[open]", // "Missing addons … Plugin <Name> (<ID>) by <Author>" [Close] (r506.4)
  // Start page / empty editor: links that create or open a project (r506.4)
  startPageProjectLinks: "a.createnew, a.openexamplebrowser",

  // --- project bar (r506.4) ---
  projectBar: "#projectBar",
  treeItem: "ui-treeitem",
  treeItemName: ".tree-item-name",
  treeItemWrap: ".tree-item-wrap",
  treeProject: "ui-treeitem.project",
  treeLayout: "ui-treeitem.layout",
  treeEventSheet: "ui-treeitem.eventSheet",
  treeObjectType: "ui-treeitem.objectType",
  treeFamily: "ui-treeitem.family", // a family in the Project Bar (verified r506.4)
  tree: "ui-tree",
  treeEditInput: "input.tree-edit-text", // inline rename box; focused while naming a new/renamed item (r506.4)
  treeChildren: "ui-treeitem-children", // a folder item's children follow it as this sibling (r506.4)
  treeFileGroupClass: "fileGroup", // Sounds, Music, Videos, Fonts, Icons & screenshots, Files, Scripts
  treeParentClass: "parentItem", // folders; collapsed folders keep their children in the DOM (verified r506.4)
  // Project-bar item classes watched for structural changes (r506.4). Root folders ("Layouts",
  // "Object types", "Families", …) are the direct children of the project item and are skipped.
  treeStructKinds: ["layout", "eventSheet", "objectType", "family", "timeline", "flowchart", "model3d"],

  // --- preview: toolbar "Preview layout" (✅ div[title="Preview layout"] in ui-toolbar-split-button, r506.4); "Debug…" titles 🧪 ---
  previewControl: '[title^="Preview"], [aria-label^="Preview"], [title^="Debug"], [aria-label^="Debug"]',
  // Main menu (r506.4): #mainMenuButton opens ui-menu.mainmenu; "Project" opens a second ui-menu with
  // Save, Save as, Preview, Remote preview, Debug, Export, … Items need clicks with coordinates.
  mainMenuButton: "#mainMenuButton",
  // View → Bars → Instances Bar (r506.4): a floating ui-pane listing the active layout's instances as
  // tree items "Name - UID"; clicking one selects that instance (properties bar updates synchronously).
  instancesBar: "#instanceBar",
  codeEditor: ".monaco-editor:not(.construct-monaco-overlay)", // a script tab's editor (Monaco, r506.4)
  codeCursor: ".cursors-layer .cursor",
  layersBar: "#layersBar", // only in the DOM while its tab (shared with the Tilemap bar) is active (r506.4)
  // The bar's scrolling list. It only renders the rows in view (~10 of 151, verified r506.4): rows
  // for other instances appear a few ms after scrolling it.
  instancesTree: "#instanceBar ui-tree",
  // Instance variables (r506.4): properties bar "Instance variables" link → this dialog: a ui-table
  // whose rows (ui-table-row, not [filler]) have cells [columnname=name|type|initial-value|show|description]
  // ("show" = an icon when ticked). Footer link "Add new instance variable"; right-click a row →
  // menu Add instance variable / Edit / Delete. Close = ui-close-button.
  ivarsDialog: "dialog#instanceVariablesDialog",
  ivarsLink: "ui-proprow.instanceVariables.addEditLink a",
  ivarsAdd: "a.tableFooterContent",
  ivarTable: "ui-table",
  ivarRows: "ui-table .table-scroll-container ui-table-row:not([filler])",
  ivarCellName: "[columnname=name]",
  ivarCellType: "[columnname=type]",
  ivarCellInitial: "[columnname=initial-value]",
  ivarCellShow: "[columnname=show] ui-icon",
  ivarCellDescription: "[columnname=description]",
  propControl: "ui-propvalue input, ui-propvalue select, ui-propvalue textarea",
  dialogButton: "button",
  openDialogs: "dialog[open]",
  dialogClose: "ui-close-button",
  ivarEditDialog: "dialog#editInstanceVariableDialog",
  ivarName: "#instVarNameInput",
  ivarType: "#instVarTypeSelect", // number | string | boolean
  ivarInitial: "#instVarInitialInput",
  ivarDesc: "#instVarDescInput",
  ivarShow: "#instVarShowInput",
  menuItem: "ui-menuitem",
  menu: "ui-menu", // a (sub)menu panel; the main menu is ui-menu.mainmenu (r506.4)
  menuRoot: "ui-menu",
  menuItemText: ".menu-item-text",

  // --- panes ---
  paneCaptionText: ".pane-caption-text",
  propertiesBar: "#propertiesBar",
  propRow: "ui-proprow",
  propName: "ui-propname",
  propValue: "ui-propvalue",

  // --- event sheet view (r506.4) ---
  eventSheetPane: "ui-pane.eventSheetViewPane",
  eventSheetBody: "ui-body.eventSheetView", // focus + clipboard/key event target
  eventSheetRoot: ".eventSheetRootView",
  evNumber: "eventNumber", // class names (used with classList)
  evCondWrap: "conditionBlockWrap",
  evActWrap: "actionBlockWrap",
  evChildrenWrap: "eventChildrenWrap",
  evChildrenContainer: ".eventChildrenContainer",
  evCondBlock: ".conditionBlock", // whole-event selection target for blocks
  evCondDesc: ".conditionDescCell",
  evActionRow: ".actionBlock",
  evAddRowClassPrefix: "add", // e.g. addGroupEventRow: UI rows, not events
  evGroupTag: "event-group",
  evCommentTag: "event-comment",
  evVariableTag: "event-variable",

  // --- add condition/action dialogs (r506.4) ---
  dlgPickObject: "dialog#pickACObjectDialog", // "Add condition" / "Add action"
  dlgPickAce: "dialog#pickActionConditionDialog", // "Add 'System' condition"
  dlgParams: "dialog#parametersDialog", // "Parameters for System: Is between angles"
  // In-place edit dialogs (r506.4): double-clicking a variable / group row opens these.
  dlgEditVariable: "dialog#editEventVariableDialog",
  varName: "#eventVarNameInput",
  varType: "#eventVarTypeSelect", // boolean | number | string
  varInitial: "#eventVarInitialInput",
  varDesc: "#eventVarDescInput",
  varStatic: "#eventVarStaticCheck",
  varConstant: "#eventVarConstantCheck",
  dlgEditGroup: "dialog#editEventGroupDialog",
  groupName: "#eventGroupNameInput",
  groupDesc: "#eventGroupDescriptionInput",
  groupActive: "#eventGroupActiveCheck",
  // Dialogs that edit an existing row or add one next to it. Verified r506.4: editEventGroupDialog
  // ("Add group"/"Edit group"), editEventVariableDialog ("Add global variable"). Functions, custom
  // actions and includes are matched by id/caption (🧪 not seen yet).
  dlgRowEdit: "dialog#editEventGroupDialog, dialog#editEventVariableDialog, dialog[id*='unction' i], dialog[id*='ustomAction' i], dialog[id*='omment' i]",
  dlgRowEditCaption: /^(add|edit)\s+(group|global variable|local variable|static variable|variable|function|custom action|comment|parameter|include)/i,
  dlgCaption: "ui-dialog-caption",
  paramControl: ".expressionParameterControl",

  // --- layout view (r506.4) ---
  layoutPane: "ui-pane.layoutViewPane",
  layoutCanvasWrap: ".layoutViewCanvasWrap",
  // The element that actually receives pointer events over the canvas (verified r506.4).
  // NEVER dispatch synthetic mouse events here: Construct's layout view crashes ("Oops! Something went wrong").
  layoutScroll: ".layoutScrollContainer",
  layoutCanvas: "canvas.layoutView",
  layoutStatusMouse: ".layoutViewStatusMouse", // "Mouse: (291, 234)"
  layoutStatus: ".layoutViewStatus", // contains "Zoom: 100%"

  // --- animations / image editor (✅ verified r506.4, owner round 10: one dialog for every kind) ---
  imageEditorDialog: "dialog#animationsEditorDialog, dialog#imageEditorDialog, dialog[id*='nimation'], dialog[id*='mageEditor']",
  // Its caption: "Animations Editor: Hero" (Sprite), "Image Editor: Panel" (9-patch), "Tiled Background
  // Editor: Tiles"…, so any "… Editor: <object type>".
  imageEditorCaption: /^[^:]*(?:editor|edit image|edit animations)\s*[:\-–]\s*(.+)$/i,
  /** The editor's work areas (canvas, tools, frames, animations, properties), not its title bar. */
  imageEditorWork: "ui-animation-editor-panel, ui-palette",
} as const;

/** UNVERIFIED_UI: all selectors below are assumptions, NOT r506.4 observations.
 * See docs/UNVERIFIED-UI.md before changing their status or claiming live support. */
export const UNVERIFIED_SEL = {
  behaviorsDialog: "dialog#behaviorsDialog, dialog#objectBehaviorsDialog",
  effectsDialog: "dialog#effectsDialog, dialog#objectEffectsDialog",
  behaviorsLink: "ui-proprow.behaviors.addEditLink a, ui-proprow.behaviours.addEditLink a",
  effectsLink: "ui-proprow.effects.addEditLink a",
  componentTable: "ui-table",
  // the header is a ui-table-row[toprow] outside the scroll container (verified r506.4)
  componentRows: ".table-scroll-container ui-table-row:not([filler])",
  componentName: "[columnname=name]",
  behaviorAddon: "[columnname=behavior], [columnname=type]",
  effectAddon: "[columnname=effect], [columnname=type]",
  componentAdd: "a.tableFooterContent",
  behaviorPicker: "dialog#createNewBehaviorDialog, dialog#addBehaviorDialog",
  effectPicker: "dialog#createNewEffectDialog, dialog#addEffectDialog",
  pickerSearch: "input[type=search], input[type=text]",
  pickerItem: "ui-iconviewitem",
  pickerItemText: ".iconViewItemText",
  nameInput: "input[type=text], input:not([type])",
  // Rename (row menu) edits the name cell in place: this input appears in it, holding the current
  // name; Enter commits (verified r506.4, behaviors dialog). There is no prompt dialog.
  tableEditInput: "input.table-edit-text",
} as const;

/** Features declare probes; failed probes disable the feature (see ARCHITECTURE §10). */
export interface Probe {
  name: string;
  check: () => boolean;
}

export const PROBES: Record<string, Probe[]> = {
  presence: [
    { name: "main tabbar", check: () => !!document.querySelector(SEL.mainTabbar) },
    { name: "project bar", check: () => !!document.querySelector(SEL.projectBar) },
  ],
};
