
const SDK = globalThis.SDK;
const PLUGIN_CLASS = SDK.Plugins.ConstructCollab_Bridge;

PLUGIN_CLASS.Instance = class ConstructCollabBridgeInstance extends SDK.IInstanceBase
{
	constructor(sdkType, inst)
	{
		super(sdkType, inst);
		PLUGIN_CLASS.publishProject(sdkType.GetObjectType());
	}

	Release()
	{
		const b = globalThis.__constructCollabSDK;
		if (b && b.objectType === this.GetObjectType())
			delete globalThis.__constructCollabSDK;
	}

	OnCreate()
	{
	}

	OnPropertyChanged(_id, _value)
	{
	}

	LoadC2Property(_name, _valueString)
	{
		return false;
	}
};
