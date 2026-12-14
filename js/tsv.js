// Tables of a FLARE report bundle: tab-separated text with one header line
// and no quoting, as written by the pipeline.
//
// Cells are converted by column, never by guessing from their content: a
// trait or variant identifier that happens to look like a number (Pan-UKBB
// phenotype codes do) has to stay text, or it would no longer match the same
// identifier in another table.

export function parseTsv(text) {
  const lines = text.split(/\r?\n/);
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  if (!lines.length) return { columns: [], rows: [] };
  const columns = lines[0].split("\t");
  const rows = new Array(lines.length - 1);
  for (let i = 1; i < lines.length; i++) {
    const cells = lines[i].split("\t");
    if (cells.length !== columns.length) {
      throw new Error(
        `Line ${i + 1} has ${cells.length} fields but the header has ${columns.length}.`
      );
    }
    rows[i - 1] = cells;
  }
  return { columns, rows };
}

export function toNumber(cell) {
  if (cell === undefined || cell === null || cell === "" || cell === "NA" || cell === "NaN") {
    return null;
  }
  const x = Number(cell);
  return Number.isFinite(x) ? x : null;
}

export function toBoolean(cell) {
  if (cell === "TRUE" || cell === "true") return true;
  if (cell === "FALSE" || cell === "false") return false;
  return null;
}

export function toText(cell) {
  return cell === undefined || cell === null || cell === "NA" ? null : cell;
}

// Which columns of each table are numbers or TRUE/FALSE. Every other column
// is text. A column that a later pipeline version adds is kept as text.
export const SCHEMAS = {
  traits: {
    // extra_variance, se_factor: since pipeline 0.4.0 (FLARE 4.0.0)
    number: ["n", "n_cases", "n_controls", "neff", "h2", "h2_z", "median_se", "fit_unit", "extra_variance", "se_factor"],
    boolean: ["selected"],
  },
  factors: {
    number: ["n_traits", "n_variants", "screen_statistic", "screen_marginal",
             "screen_threshold", "gene_sets_tested", "gene_sets_enriched"],
    boolean: ["pass_screen"],
  },
  top_loci: { number: ["rank", "pos_grch37", "pos_grch38", "score"], boolean: [] },
  enrichment: {
    number: ["set_genes", "factor_genes", "background_genes", "overlap", "p", "q"],
    boolean: [],
  },
  convergence: {
    number: ["sweeps", "objective", "u_steps", "u_residual"],
    boolean: ["converged"],
  },
  variants: { number: ["pos_grch37", "pos_grch38", "min_p", "graph_edges"], boolean: [] },
};

// One object per row, converted by the schema of the named table.
export function toObjects(table, schemaName) {
  const schema = SCHEMAS[schemaName] || { number: [], boolean: [] };
  const convert = table.columns.map((name) =>
    schema.number.includes(name) ? toNumber : schema.boolean.includes(name) ? toBoolean : toText
  );
  return table.rows.map((cells) => {
    const row = {};
    for (let j = 0; j < table.columns.length; j++) row[table.columns[j]] = convert[j](cells[j]);
    return row;
  });
}

// A table whose first column names the rows and whose other columns are
// numbers (loadings: trait by factor; scores: variant by factor).
export function toMatrix(table) {
  return {
    rows: table.rows.map((cells) => cells[0]),
    columns: table.columns.slice(1),
    values: table.rows.map((cells) => cells.slice(1).map((c) => toNumber(c) ?? 0)),
  };
}
