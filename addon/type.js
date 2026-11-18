
const SDK = globalThis.SDK;
const PLUGIN_CLASS = SDK.Plugins.ConstructCollab_Bridge;

// The ONLY job of this addon: hand the editor SDK's IProject to the Construct Collab core (injected by the app).
// It never touches the editor DOM (per Scirra's editor-script guidance); all UI lives in the core.
function publishProject(iObjectType)
{
	try
	{
		const project = iObjectType.GetProject();
		globalThis.__constructCollabSDK = { project, objectType: iObjectType, version: "0.1.0" };
	}
	catch (e)
	{
		console.warn("[Construct Collab bridge] could not publish project", e);
	}
}

PLUGIN_CLASS.Type = class ConstructCollabBridgeType extends SDK.ITypeBase
{
	constructor(sdkPlugin, iObjectType)
	{
		super(sdkPlugin, iObjectType);
		publishProject(iObjectType);
	}
};

PLUGIN_CLASS.publishProject = publishProject;
