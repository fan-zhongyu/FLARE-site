// What the projection page concludes from a file that has been read: which
// build, which direction, whether the ancestry fits, how much of the panel is
// covered, and what is left to ask.
//
// The checks are those of the pipeline's intake stage. A check that cannot be
// decided from the file becomes a question; an answer is never assumed. Three
// things differ from the pipeline, the first two as the design of the
// projection says: a file of another ancestry than the panel is refused, not
// asked about; at least 80% of the usable variants of the panel must carry an
// estimate, which is looked at before the alleles are asked about; and where
// the frequencies cannot confirm the ancestry, the reader is asked to.

import {
  buildEvidence, detectBuild, frequencyAgreement, harmonize, ANCESTRY_MIN_CORRELATION, MIN_COMPARED,
} from "./sumstats.js";

export const MIN_OVERLAP = 0.8;

const percent = (x) => (x === null || x === undefined ? "an unknown share" : `${Number((100 * x).toPrecision(3))}%`);
const count = (n) => n.toLocaleString("en-US");
const BUILD_NAMES = { GRCh37: "GRCh37 (hg19)", GRCh38: "GRCh38 (hg38)" };

// `answers` maps a question code to the option the reader chose.
// `panel` gives the words for the panel: { ancestry, cohort }.
// Returns
//   lines      what was found, in order: { label, status, text }, status one
//              of "ok", "ask", "stop", "wait"
//   questions  the open and the answered questions: { code, text, options, answer }
//   stops      reasons the file cannot be projected: { code, text }
//   ready      nothing open, nothing in the way
//   table      the harmonized trait when the checks got that far
export function assess(scan, reference, answers = {}, panel = {}) {
  const out = { lines: [], questions: [], stops: [], ready: false, table: null, counts: null,
                build: null, swap: false, evidence: null, agreement: null, overlap: null };
  const c = scan.columns;
  const line = (label, status, text) => out.lines.push({ label, status, text });
  const ask = (code, text, options) => {
    const answer = answers[code] ?? null;
    out.questions.push({ code, text, options, answer });
    return answer;
  };
  const stop = (code, text) => out.stops.push({ code, text });
  const waiting = (labels) => { for (const label of labels) line(label, "wait", "Waits for the answer above."); return out; };

  // rows
  const parts = [`${count(scan.rows)} rows read`, `${count(scan.finite)} with a usable effect and standard error`];
  if ("eaf" in c) parts.push(`${count(scan.frequent)} of them with an effect-allele frequency between 1% and 99%`);
  if ("info" in c) parts.push(`${count(scan.imputed)} of them with an imputation quality above 0.9`);
  if (scan.malformed) parts.push(`${count(scan.malformed)} lines with another number of fields than the header were skipped`);
  line("Rows", "ok", `${parts.join("; ")}.`);

  // genome build
  let build = null;
  if ("chr" in c && "pos" in c && reference.builds.length) {
    const evidence = buildEvidence(scan, reference);
    const detected = detectBuild(evidence, reference);
    out.evidence = evidence;
    const shares = reference.builds.map((b) => `${percent(evidence[b])} sit at their ${b} position`).join(" and ");
    const found = `of ${count(evidence.compared)} variants compared by ${evidence.paired_by}, ${shares}`;
    if (detected) {
      build = detected;
      line("Genome build", "ok", `${detected}: ${found}.`);
    } else {
      const options = reference.builds.map((b) => ({ id: b, label: BUILD_NAMES[b] }));
      if ("snp" in c) options.push({ id: "name", label: "Neither: match the variants by name" });
      const answer = ask("build_unknown",
        `The positions do not clearly fit one genome build: ${found}. Which build is the file in?`, options);
      if (answer === null) {
        line("Genome build", "ask", "Not clear from the positions; see the question.");
        return waiting(["Variants of the panel", "Effect allele", "Ancestry"]);
      }
      build = answer === "name" ? null : answer;
      line("Genome build", "ok", build ? `${build}, as you answered.` : "Not used: the variants are matched by name, as you answered.");
    }
  } else {
    line("Genome build", "ok", "Not needed: the variants are matched by name.");
  }
  out.build = build;

  // variants of the panel: which rows are at a variant of the fit does not
  // depend on which allele the effects are counted for, so this is settled
  // before the questions about the alleles
  const direction = answers.allele_direction ?? null;
  const swap = direction === "swap";
  out.swap = swap;
  const h = harmonize(scan, reference, build, swap);
  out.counts = h.counts;
  const matched = h.table.variant.length;
  const usable = reference.variant.length;
  const share = usable ? matched / usable : 0;
  out.overlap = { panel: usable, matched, share };
  const steps = `${count(h.counts.in_reference)} rows that pass the filters are at a variant of the panel, ` +
    `${count(h.counts.alleles_match)} of them with the panel's alleles, ${count(matched)} reported once`;
  if (matched === 0 || share < MIN_OVERLAP) {
    line("Variants of the panel", "stop", `${count(matched)} of ${count(usable)} (${percent(share)}): ${steps}.`);
    stop("overlap_low",
      `The file has a usable estimate at ${count(matched)} of the ${count(usable)} variants the projection uses (${percent(share)}). ` +
      `At least ${100 * MIN_OVERLAP}% are needed; variants without an estimate are not imputed.`);
    return out;
  }
  line("Variants of the panel", "ok", `${count(matched)} of ${count(usable)} (${percent(share)}): ${steps}.`);

  // effect allele, by the allele frequencies
  const ea = swap ? c.other_allele : c.effect_allele;
  const agreement = frequencyAgreement(scan, reference, h.pairing);
  out.agreement = agreement;
  const r = agreement.correlation;
  const measured = r === null ? "" :
    `correlation ${Number(r.toPrecision(3))} between the file's and the panel's allele frequencies over ${count(agreement.compared)} variants`;
  const either = [{ id: "swap", label: `${c.other_allele} is the effect allele` },
                  { id: "keep", label: `${c.effect_allele} is the effect allele` }];
  if (r === null) {
    const why = !("eaf" in c) ? "the file has no allele frequency column"
      : !reference.freq ? "this fit carries no allele frequencies to compare with"
      : `only ${count(agreement.compared)} matched variants have a frequency (${MIN_COMPARED} are needed)`;
    const answer = ask("allele_direction",
      `The direction of the effects cannot be checked against allele frequencies: ${why}. ` +
      `The effect allele is taken to be column ${c.effect_allele} and the other allele column ${c.other_allele}. Is that right?`,
      [{ id: "keep", label: `Yes, ${c.effect_allele} is the effect allele` },
       { id: "swap", label: `No, ${c.other_allele} is the effect allele` }]);
    if (answer === null) {
      line("Effect allele", "ask", "Cannot be checked; see the question.");
      return waiting(["Ancestry"]);
    }
    line("Effect allele", "ok", `Column ${ea}, as you answered (not checked against frequencies).`);
  } else if (r < 0 && direction === null) {
    ask("allele_direction",
      `The effect allele is taken to be column ${c.effect_allele}, but its frequencies run against the panel's (${measured}), ` +
      "as they do when the other allele column is the effect allele. Which is it?", either);
    line("Effect allele", "ask", "The frequencies run against the panel's; see the question.");
    return waiting(["Ancestry"]);
  } else if (direction !== null) {
    if (r < 0) {
      ask("allele_direction",
        `Column ${ea} is used as the effect allele although its frequencies run against the panel's (${measured}).`, either);
    }
    line("Effect allele", "ok", `Column ${ea}, as you answered (${measured}).`);
  } else {
    line("Effect allele", "ok", `Column ${ea}: ${measured}.`);
  }

  // ancestry
  const ancestry = panel.ancestry || "the ancestry of the panel";
  if (r === null || r < 0) {
    const answer = ask("ancestry_unchecked",
      (r === null ? "The ancestry of the file cannot be checked against allele frequencies either. "
                  : "Frequencies that run against the panel's cannot confirm the ancestry of the file. ") +
      `The panel is of ${ancestry} ancestry. Were the samples of your trait of the same ancestry?`,
      [{ id: "yes", label: "Yes, the same ancestry" }, { id: "no", label: "No" }]);
    if (answer === null) {
      line("Ancestry", "ask", "Cannot be checked; see the question.");
      return out;
    }
    if (answer === "no") {
      line("Ancestry", "stop", "Another ancestry than the panel's, as you answered.");
      stop("ancestry_mismatch", `A trait is projected only onto a panel of its own ancestry; this panel is ${ancestry}.`);
      return out;
    }
    line("Ancestry", "ok", `${ancestry}, as you answered (not checked against frequencies).`);
  } else if (r < ANCESTRY_MIN_CORRELATION) {
    line("Ancestry", "stop", `The allele frequencies do not look like ${ancestry}: ${measured}.`);
    stop("ancestry_mismatch",
      `The allele frequencies of the file do not look like the ancestry of this panel (${ancestry}): ${measured}; ` +
      `files of the same ancestry are above ${ANCESTRY_MIN_CORRELATION}. A trait is projected only onto a panel of its own ancestry.`);
    return out;
  } else {
    line("Ancestry", "ok", `Looks like ${ancestry}: ${measured} (the same ancestry gives more than ${ANCESTRY_MIN_CORRELATION}).`);
  }
  out.table = h.table;

  // one question that no file answers
  const cohort = panel.cohort ? ` (${panel.cohort})` : "";
  const same = ask("same_cohort",
    `Do the samples of your trait overlap with the cohort of this panel${cohort}? Shared samples make the noise of your trait ` +
    "resemble the noise of the panel's traits, which pulls loadings away from zero by an amount the projection does not estimate.",
    [{ id: "no", label: "No shared samples" }, { id: "yes", label: "Yes, shared samples" }, { id: "unsure", label: "I do not know" }]);
  out.ready = same !== null && out.questions.every((q) => q.answer !== null);
  return out;
}
