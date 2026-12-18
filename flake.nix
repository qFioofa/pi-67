{
  description = "pi-67 — clean Pi config with the 6 7 meme panels";

  outputs = { self }: {
    # Deploys the agent config into ~/.pi/agent without touching Pi runtime
    # state (sessions, auth, logs). Enable with:
    #   programs.pi-67.enable = true;
    homeManagerModules.default = import ./nix/hm-module.nix { inherit self; };
    homeManagerModules.pi-67 = self.homeManagerModules.default;
  };
}
