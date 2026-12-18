# Home Manager module for the pi-67 configuration.
#
# Usage (flakes):
#
#   imports = [ pi-67.homeManagerModules.default ];
#   programs.pi-67.enable = true;
#
# Only declarative files are linked. Pi keeps sessions, auth and logs under
# ~/.pi/agent, so the directory itself must stay writable.
{ self }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.programs.pi-67;
in
{
  options.programs.pi-67 = {
    enable = lib.mkEnableOption "the pi-67 configuration";

    package = lib.mkOption {
      type = lib.types.nullOr lib.types.package;
      default = null;
      defaultText = lib.literalExpression "null";
      description = ''
        Pi package to install alongside the config. Leave null (the default)
        to manage only the config files and run Pi from another profile.
      '';
    };
  };

  config = lib.mkIf cfg.enable {
    home.packages = lib.optional (cfg.package != null) cfg.package;
    home.sessionVariables.PI_SKIP_VERSION_CHECK = "1";

    # force = true so activation replaces symlinks left by scripts/deploy.sh.
    home.file.".pi/agent/AGENTS.md" = { source = self + "/src/agent/AGENTS.md"; force = true; };
    home.file.".pi/agent/settings.json" = { source = self + "/src/agent/settings.json"; force = true; };
    home.file.".pi/agent/themes" = { source = self + "/src/agent/themes"; force = true; };
    home.file.".pi/agent/extensions/pi-67" = { source = self + "/src/agent/extensions/pi-67"; force = true; };
  };
}
