import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const jupyterNotebookManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "jupyter-notebook",
  name: { en: "Jupyter Notebook viewer", "zh-CN": "Jupyter Notebook 查看器" },
  formats: [
    {
      name: { en: "Jupyter Notebook", "zh-CN": "Jupyter Notebook" },
      extensions: [".ipynb"],
      mimeTypes: ["application/x-ipynb+json", "application/json"],
    },
  ],
  workspaceAccess: "none",
} as const satisfies ViewerPluginManifest;
