import { VIEWER_PROTOCOL_VERSION, type ViewerPluginManifest } from "@anyfile/viewer-protocol";

export const medicalVolumeManifest: ViewerPluginManifest = {
  protocolVersion: VIEWER_PROTOCOL_VERSION,
  id: "medical-volume",
  name: {
    en: "Medical & scientific volume viewer",
    "zh-CN": "医学与科学体数据查看器",
  },
  formats: [
    {
      name: {
        en: "NIfTI neuroimaging volume",
        "zh-CN": "NIfTI 神经影像体数据",
      },
      extensions: [".nii", ".nii.gz"],
      mimeTypes: ["application/octet-stream", "application/gzip"],
    },
    {
      name: {
        en: "NRRD scientific volume",
        "zh-CN": "NRRD 科学体数据",
      },
      extensions: [".nrrd", ".nhdr"],
      mimeTypes: ["application/octet-stream"],
    },
  ],
  workspaceAccess: "optional",
};
