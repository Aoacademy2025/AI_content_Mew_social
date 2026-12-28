// Both browser probes bundle the real EditorV2Shell, including the studio help menu.
export const editorClerkStub = `
  export const getToken = async () => null;
  export const useAuth = () => ({ userId: "clerk-1" });
  export const useClerk = () => ({ signOut: async () => {} });
`;

export const editorFontsStub = `
  export const Kanit = () => ({ variable: "kanit" });
  export const Noto_Sans_Thai = () => ({ variable: "noto" });
  export const Anuphan = () => ({ variable: "anuphan" });
`;
