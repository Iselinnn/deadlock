"GameInfo"
{
	game 		"citadel"
	title 		"Citadel"
	type		multiplayer_only

	FileSystem
	{
		//
		// Synthetic fixture: SearchPaths already edited the way community guides suggest.
		//
		SearchPaths
		{
			Game				citadel/addons
			Mod					citadel
			Write				citadel
			Game				citadel
			Mod					core
			Write				core
			Game				core
		}

		"UserSettingsPathID"		"USRLOCAL"
		"LegacyUserSettingsPathID"	"MOD"
	}

	Engine2
	{
		HasModAppSystems 1
		URLName citadel
	}
}
