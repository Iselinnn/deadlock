"GameInfo"
{
	game 		"citadel"
	title 		"Citadel"
	type		multiplayer_only
	nomodels 1
	hidden_maps
	{
		"test_speakers"			1
	}

	FileSystem
	{
		//
		// Synthetic fixture with the same shape as the stock file.
		// The SearchPaths block below is the only part the installer may touch.
		// A commented example must not count:  Game citadel/addons
		//
		SearchPaths
		{
			// Optional language path, mounted first.
			// Braces inside a comment must be ignored: } {
			Game_UILanguage		citadel_*LANGUAGE*

			// Optional low-violence path.
			Game_LowViolence	citadel_lv

			Game				citadel
			Game				core
		}

		"UserSettingsPathID"		"USRLOCAL"
		"LegacyUserSettingsPathID"	"MOD"
	}

	Engine2
	{
		HasModAppSystems 1
		Capable64Bit 1
		URLName citadel
		PauseOnCtrlConsole 0 // trailing comment
	}

	ToolsEnvironment
	{
		"Engine"	"Source 2"
		"ToolsDir"	"../sdktools"	// relative to the mod path
	}

	ConVars
	{
		"rate"
		{
			"min"		"133120"
			"default"	"786432"
			"max"		"1000000"
		}

		"fps_max"		"400"
		"fps_max_ui"	"120"
	}
}
