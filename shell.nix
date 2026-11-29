{
  pkgs ? import <nixpkgs> { },
}:

let
  gstPlugins = with pkgs.gst_all_1; [
    gstreamer
    gst-plugins-base
    gst-plugins-good
    gst-plugins-bad
    gst-plugins-ugly
  ];

  runtimeLibs = with pkgs; [
    # Tauri v2 / WebKitGTK / GTK3
    webkitgtk_4_1
    gtk3
    libsoup_3
    glib
    glib-networking
    cairo
    pango
    gdk-pixbuf
    atk
    librsvg
    openssl
    libayatana-appindicator

    # Audio & media (HTML5 <audio> MP3 streaming + optional native ALSA)
    alsa-lib

    # Graphics / windowing (Wayland, X11, fonts)
    wayland
    libxkbcommon
    vulkan-loader
    libGL
    fontconfig
  ] ++ gstPlugins;
in
pkgs.mkShell {
  nativeBuildInputs = with pkgs; [
    pkg-config
    gobject-introspection
  ];

  buildInputs = runtimeLibs;

  LD_LIBRARY_PATH = pkgs.lib.makeLibraryPath runtimeLibs;
  GIO_MODULE_DIR = "${pkgs.glib-networking}/lib/gio/modules";
  GST_PLUGIN_SYSTEM_PATH_1_0 = pkgs.lib.makeSearchPathOutput "lib" "lib/gstreamer-1.0" gstPlugins;

  shellHook = ''
    export XDG_DATA_DIRS="${pkgs.gsettings-desktop-schemas}/share/gsettings-schemas/${pkgs.gsettings-desktop-schemas.name}:${pkgs.gtk3}/share/gsettings-schemas/${pkgs.gtk3.name}:$XDG_DATA_DIRS"
  '';
}
