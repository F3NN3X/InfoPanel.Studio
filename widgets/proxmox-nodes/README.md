# Proxmox nodes (example)

An example widget package that reads a server of yours. It declares `sources` (Proxmox's API token header), one `data` route
(`api2/json/nodes`, every 10 s) and no permissions: the app's server makes the requests with the token the user enters in the
widget's **Connection** section, and `widget.js` gets only the JSON. Load this folder in **Marketplace › Developer** to try it.
