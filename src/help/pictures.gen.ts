// Written by scripts/help-pictures.mjs. Not by hand.
// w, h: the size on the page. clip: it moves. of: what the files it shows looked like then.
export const PICTURES = /*json*/{
  "sm-draw": {"w":652,"h":372,"clip":true,"of":"b86b0c6c1b"},
  "sm-formula": {"w":1080,"h":704,"of":"f5f9ce5e84"},
  "sm-group": {"w":812,"h":340,"clip":true,"of":"b86b0c6c1b"},
  "sm-live": {"w":1300,"h":604,"clip":true,"of":"7a87ad3ab6"},
  "sm-overview": {"w":1080,"h":728,"of":"4fca9d18c8"}
}/*end*/ as const;

export type PictureId = keyof typeof PICTURES;
