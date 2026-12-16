// A missing section is different from a completed review that returned no findings.
const reviewLabels = {
  topology: "Deployment topology", findings: "Findings", capacityModel: "Capacity model",
  costModel: "Cost estimate", scaling: "Scaling and tests", multicloud: "Hosting options",
  iamAndNetwork: "Identity and network", compliance: "Compliance", selfHosted: "Self-hosting",
};

export function reviewSections(spec) {
  return Object.entries(reviewLabels).map(([key, label]) => {
    const section = spec.reviewScope?.sections?.[key];
    const data = key === "topology" ? spec.environments : key === "capacityModel" ? spec.capacityModel ?? spec.pgSimulatorDefaults : spec[key];
    const supplied = data != null && (key !== "topology" || Object.keys(data).length > 0);
    const status = section?.status || (data?.notApplicable ? "inapplicable" : supplied ? "supplied" : "unknown");
    const detail = section?.evidence || section?.reason || data?.notApplicable ||
      (supplied ? "Supplied without a section review." : "No evidence supplied.");
    return { key, label, status, detail, supplied };
  });
}

export function sectionText(section) {
  const status = { assessed: "Assessed", inapplicable: "Inapplicable", unknown: "Not assessed", supplied: "Supplied" };
  return [section.label, status[section.status], section.detail].join(" · ");
}
