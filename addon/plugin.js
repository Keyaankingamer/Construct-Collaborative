
const SDK = globalThis.SDK;

// *** NEVER CHANGE THE PLUGIN ID *** (it would break every project using the addon)
const PLUGIN_ID = "ConstructCollab_Bridge";
const PLUGIN_CATEGORY = "general";

const PLUGIN_CLASS = SDK.Plugins.ConstructCollab_Bridge = class ConstructCollabBridgePlugin extends SDK.IPluginBase
{
	constructor()
	{
		super(PLUGIN_ID);

		SDK.Lang.PushContext("plugins." + PLUGIN_ID.toLowerCase());

		this._info.SetName(globalThis.lang(".name"));
		this._info.SetDescription(globalThis.lang(".description"));
		this._info.SetCategory(PLUGIN_CATEGORY);
		this._info.SetAuthor("Construct Collab");
		this._info.SetHelpUrl(globalThis.lang(".help-url"));
		this._info.SetIsSingleGlobal(true);
		this._info.SetCanBeBundled(true);
		this._info.SetRuntimeModuleMainScript("c3runtime/main.js");

		SDK.Lang.PushContext(".properties");
		this._info.SetProperties([]);
		SDK.Lang.PopContext();

		SDK.Lang.PopContext();
	}
};

PLUGIN_CLASS.Register(PLUGIN_ID, PLUGIN_CLASS);
