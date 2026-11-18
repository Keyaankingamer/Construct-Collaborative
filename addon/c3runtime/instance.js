
const C3 = globalThis.C3;

// Runtime side intentionally does nothing: collaboration is an editor-only feature.
C3.Plugins.ConstructCollab_Bridge.Instance = class ConstructCollabBridgeInstance extends globalThis.ISDKInstanceBase
{
	constructor()
	{
		super();
	}

	_release()
	{
		super._release();
	}
};
