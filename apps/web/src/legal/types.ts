export interface LegalSection {
  h: string;
  p?: string[];
  li?: string[];
}

export interface LegalDocument {
  title: string;
  /** Date of this draft. */
  updated: string;
  intro?: string[];
  sections: LegalSection[];
}
