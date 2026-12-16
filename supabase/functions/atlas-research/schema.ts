export const schema = {
  type: "object",
  properties: {
    key: {
      type: "string",
      pattern: "^[a-zA-Z0-9._:-]{1,150}$",
      description:
        "Unique persistent key for this contribution. Preserve exactly across retries.",
    },
    id: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,119}$" },
    name: { type: "string" },
    en: { type: "string" },
    body: {
      type: "string",
      minLength: 1,
      maxLength: 200000,
      description:
        "Complete public-safe Chinese research text. Never include private notes, personal projects, credentials or unpublished correspondence.",
    },
    expected: {
      type: "string",
      description:
        "Use exact preview timestamp for existing targets. Omit for new records.",
    },
    serial: { type: "string", pattern: "^0(0[1-9]|[1-7][0-9]|8[01])$" },
    origin: { type: "string" },
    aliases: {
      type: "array",
      items: { type: "string", maxLength: 200 },
      maxItems: 200,
    },
    tags: {
      type: "array",
      items: { type: "string", maxLength: 200 },
      maxItems: 200,
    },
    related_ids: {
      type: "array",
      items: { type: "string", maxLength: 200 },
      maxItems: 200,
    },
    sources: {
      type: "array",
      items: {
        type: "object",
        properties: {
          label: { type: "string" },
          url: { type: "string" },
          note: { type: "string" },
          category: { type: "string" },
          author: { type: "string" },
          date: { type: "string" },
          doi: { type: "string" },
          provider: { type: "string" },
          subject: { type: "string" },
          retrieved: { type: "string" },
          check: { type: "string" },
        },
        required: [
          "label",
          "url",
          "note",
          "category",
          "author",
          "date",
          "provider",
          "subject",
          "retrieved",
          "check",
        ],
        additionalProperties: false,
      },
      maxItems: 200,
    },
    works: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          year: { type: "string" },
          medium: { type: "string" },
          analysis: { type: "string" },
          plates: {
            type: "array",
            items: {
              type: "object",
              properties: {
                url: { type: "string" },
                credit: { type: "string" },
                license: { type: "string" },
                retrieved: { type: "string" },
                match: { type: "string" },
                view: { type: "string" },
                artist: { type: "string" },
              },
              required: [
                "url",
                "credit",
                "license",
                "retrieved",
                "match",
                "view",
                "artist",
              ],
              additionalProperties: false,
            },
            maxItems: 30,
          },
        },
        required: ["title", "year", "analysis"],
        additionalProperties: false,
      },
      maxItems: 200,
    },
  },
  required: ["key", "id", "name", "body"],
  additionalProperties: false,
};
