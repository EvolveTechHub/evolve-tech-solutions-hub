import { clientFromRequest, clientJson } from "../../lib/client-auth.js";

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 25000;
const MAX_COLUMNS = 100;
const MAX_CELL = 2000;

function detectDelimiter(text) {
  const first = text.split(/\r\n|\n|\r/).find(line => line.trim() !== "") || "";
  const candidates = [",", ";", "\\t"];
  let best = ",", bestCount = 0;
  for (const delimiter of candidates) {
    let count = 0, quoted = false;
    for (let i = 0; i < first.length; i++) {
      if (first[i] === '"' && first[i + 1] === '"' && quoted) { i++; continue; }
      if (first[i] === '"') quoted = !quoted;
      else if (first[i] === delimiter && !quoted) count++;
    }
    if (count > bestCount) { best = delimiter; bestCount = count; }
  }
  return best;
}

function parseCsv(text) {
  const delimiter = detectDelimiter(text);
  const rows = [];
  let row = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.length === 0) quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some(v => v.trim() !== "")) rows.push(row);
      row = [];
      if (rows.length > MAX_ROWS + 1) throw new Error("ROW_LIMIT");
    } else cell += ch;
    if (cell.length > MAX_CELL) throw new Error("CELL_LIMIT");
  }
  if (quoted) throw new Error("INVALID_CSV");
  row.push(cell);
  if (row.some(v => v.trim() !== "")) rows.push(row);
  return rows;
}

function dateKey(value) {
  const v = String(value || "").trim();
  // ISO-like year-first dates, including spreadsheet exports such as 2026.0/1/1.
  let m = v.match(/^(\d{4})(?:\.0+)?[-/.](\d{1,2})[-/.](\d{1,2})(?:[Tt ].*)?$/);
  if (m) {
    const y = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    const d = new Date(Date.UTC(y, month - 1, day));
    if (d.getUTCFullYear() === y && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) return d.toISOString().slice(0, 10);
  }
  // Unambiguous day-first or month-first dates only; ambiguous forms are rejected.
  m = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) {
    const a = Number(m[1]), b = Number(m[2]), y = Number(m[3]);
    const month = a > 12 ? b : b > 12 ? a : 0;
    const day = a > 12 ? a : b > 12 ? b : 0;
    if (month && day) {
      const d = new Date(Date.UTC(y, month - 1, day));
      if (d.getUTCFullYear() === y && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) return d.toISOString().slice(0, 10);
    }
  }
  // Year-month values, including spreadsheet exports such as 2026.0/1.
  m = v.match(/^(\d{4})(?:\.0+)?[-/.](\d{1,2})$/);
  if (m) {
    const y = Number(m[1]), month = Number(m[2]);
    if (month >= 1 && month <= 12) return String(y).padStart(4, "0") + "-" + String(month).padStart(2, "0");
  }
  return null;
}

function numeric(value) {
  if (value.trim() === "") return null;
  const normalized = value.trim().replace(/,/g, "");
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) return null;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}


function buildDataQuality(headers, data, columns, duplicateRows, repeatedHeaderRows, rowWidthIssues) {
  const totalCells = Math.max(1, data.length * headers.length);
  const missingCells = columns.reduce((sum, column) => sum + column.missing, 0);
  const invalidNumeric = columns.filter(column => column.type === "numeric").map(column => {
    const index = headers.indexOf(column.name);
    const invalidCount = data.reduce((count, row) => count + (row[index] !== "" && numeric(row[index]) === null ? 1 : 0), 0);
    return { column: column.name, invalidCount };
  }).filter(item => item.invalidCount > 0);
  const identifierColumns = headers.map((name, index) => ({ name, index }))
    .filter(item => /^(order|invoice|transaction|receipt|reference)[ _-]?id$/i.test(item.name.trim()));
  const repeatedIdentifiers = identifierColumns.map(item => {
    const groups = new Map();
    data.forEach((row, rowIndex) => {
      const value = row[item.index];
      if (!value) return;
      if (!groups.has(value)) groups.set(value, []);
      groups.get(value).push(rowIndex + 2);
    });
    const repeated = [...groups.entries()].filter(([, indexes]) => indexes.length > 1);
    return {
      column: item.name,
      repeatedValueGroups: repeated.length,
      affectedRows: repeated.reduce((sum, [, indexes]) => sum + indexes.length, 0),
      examples: repeated.slice(0, 10).map(([value, indexes]) => ({
        value: value.slice(0, 80), rowNumbers: indexes.slice(0, 10)
      })),
      interpretation: "Repeated identifiers may represent valid multi-line transactions; review them rather than deleting them automatically."
    };
  });
  const findColumn = pattern => headers.findIndex(name => pattern.test(name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim()));
  const quantityIndex = findColumn(/^(quantity|units? sold|items? sold)(\s|$)/i);
  const priceIndex = findColumn(/^(unit price|price per unit)(\s|$)/i);
  const grossIndex = findColumn(/^(gross sales|gross revenue)(\s|$)/i);
  const netIndex = findColumn(/^(net sales|net revenue)(\s|$)/i);
  const discountIndex = findColumn(/^discount( amount)?(\s|$)/i);
  const formulaChecks = [];
  const compareFormula = (label, actualIndex, expectedForRow) => {
    if (actualIndex < 0) return;
    let checked = 0, mismatches = 0;
    data.forEach(row => {
      const actual = numeric(row[actualIndex]);
      const expected = expectedForRow(row);
      if (actual === null || expected === null || !Number.isFinite(expected)) return;
      checked++;
      if (Math.abs(actual - expected) > Math.max(0.02, Math.abs(expected) * 0.001)) mismatches++;
    });
    if (checked) formulaChecks.push({
      check: label, checkedRows: checked, mismatchRows: mismatches,
      status: mismatches ? "review" : "consistent",
      tolerance: "0.02 currency units or 0.1%, whichever is greater"
    });
  };
  if (quantityIndex >= 0 && priceIndex >= 0 && grossIndex >= 0) {
    compareFormula("Gross sales versus quantity × unit price", grossIndex, row => {
      const quantity = numeric(row[quantityIndex]), price = numeric(row[priceIndex]);
      return quantity === null || price === null ? null : quantity * price;
    });
  }
  if (grossIndex >= 0 && discountIndex >= 0 && netIndex >= 0) {
    compareFormula("Net sales versus gross sales − discount", netIndex, row => {
      const gross = numeric(row[grossIndex]), discount = numeric(row[discountIndex]);
      return gross === null || discount === null ? null : gross - discount;
    });
  }
  const duplicateRate = data.length ? duplicateRows / data.length : 0;
  const missingRate = totalCells ? missingCells / totalCells : 0;
  const invalidCount = invalidNumeric.reduce((sum, item) => sum + item.invalidCount, 0);
  const invalidRate = totalCells ? invalidCount / totalCells : 0;
  const structuralRate = data.length ? rowWidthIssues / data.length : 0;
  const repeatedHeaderRate = data.length ? repeatedHeaderRows / data.length : 0;
  const formulaChecked = formulaChecks.reduce((sum, item) => sum + item.checkedRows, 0);
  const formulaMismatches = formulaChecks.reduce((sum, item) => sum + item.mismatchRows, 0);
  const formulaMismatchRate = formulaChecked ? formulaMismatches / formulaChecked : 0;

  // Penalties are expressed in score points per percentage point of affected data.
  // Repeated identifier groups are deliberately excluded: they can be valid line items.
  const scoreDeductions = {
    missingValues: Number((missingRate * 100).toFixed(2)),
    exactDuplicateRows: Number((duplicateRate * 150).toFixed(2)),
    invalidNumericValues: Number((invalidRate * 150).toFixed(2)),
    inconsistentRowWidths: Number((structuralRate * 200).toFixed(2)),
    repeatedHeaderRows: Number((repeatedHeaderRate * 200).toFixed(2)),
    formulaMismatches: Number((formulaMismatchRate * 300).toFixed(2))
  };
  const totalDeduction = Object.values(scoreDeductions).reduce((sum, value) => sum + value, 0);
  const score = Math.max(0, Math.min(100, Number((100 - totalDeduction).toFixed(2))));
  return {
    score,
    scoreBreakdown: {
      startingScore: 100,
      deductions: scoreDeductions,
      totalDeduction: Number(totalDeduction.toFixed(2)),
      repeatedIdentifiersPenalised: false,
      explanation: "The score deducts points for missing values, exact duplicate rows, invalid numeric values, inconsistent row widths, repeated header rows and checked formula mismatches. Repeated identifiers are review signals only because they may represent legitimate multi-line transactions."
    },
    scoreScale: "0–100; screening indicator, not a certification of dataset accuracy",
    recordsAssessed: data.length,
    cellsAssessed: data.length * headers.length,
    missingCells,
    missingRatePercent: Number((missingRate * 100).toFixed(2)),
    duplicateRows,
    duplicateRatePercent: Number((duplicateRate * 100).toFixed(2)),
    repeatedHeaderRows,
    inconsistentRowWidthCount: rowWidthIssues,
    invalidNumericValues: invalidNumeric,
    repeatedIdentifiers,
    formulaChecks,
    flags: [
      ...(missingCells ? [{ severity: "warning", type: "missing_values", count: missingCells }] : []),
      ...(duplicateRows ? [{ severity: "warning", type: "exact_duplicate_rows", count: duplicateRows }] : []),
      ...(repeatedHeaderRows ? [{ severity: "warning", type: "repeated_header_rows", count: repeatedHeaderRows }] : []),
      ...(rowWidthIssues ? [{ severity: "warning", type: "inconsistent_row_width", count: rowWidthIssues }] : []),
      ...(invalidNumeric.length ? [{ severity: "warning", type: "invalid_numeric_values", count: invalidNumeric.reduce((sum, item) => sum + item.invalidCount, 0) }] : []),
      ...formulaChecks.filter(item => item.mismatchRows).map(item => ({ severity: "warning", type: "formula_mismatch", check: item.check, count: item.mismatchRows }))
    ]
  };
}

function selectAnalyticsMetricIndexes(headers, columns) {
  const candidates = columns.map((column, index) => ({ column, index }))
    .filter(item => item.column.type === "numeric");
  const score = name => {
    const value = String(name || "").toLowerCase().replace(/[_-]+/g, " ");
    if (/unit\s*price|price\s*per|discount|tax\s*rate|percent(age)?|\brate\b|average|\bavg\b/.test(value)) return -1;
    if (/\b(quantity|units? sold|items? sold)\b/.test(value)) return 100;
    if (/\bnet\s*(sales|revenue|amount)\b/.test(value)) return 95;
    if (/\bgross\s*(sales|revenue|amount)\b/.test(value)) return 90;
    if (/\b(sales|revenue|turnover|amount)\b/.test(value)) return 85;
    if (/\b(order|orders|transactions?)\s*(count|number)?\b|\bcount\b/.test(value)) return 75;
    if (/\b(cost|expense|spend)\b/.test(value)) return 65;
    return 0;
  };
  const ranked = candidates.map(item => ({ ...item, score: score(item.column.name) }))
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 3);
  if (ranked.length) return ranked.map(item => item.index);
  return candidates.filter(item => !/unit\s*price|price\s*per|discount|tax\s*rate|percent(age)?|\brate\b|average|\bavg\b/i.test(item.column.name))
    .slice(0, 3).map(item => item.index)
    .concat(candidates.length && !candidates.some(item => !/unit\s*price|price\s*per|discount|tax\s*rate|percent(age)?|\brate\b|average|\bavg\b/i.test(item.column.name)) ? candidates.slice(0, 3).map(item => item.index) : [])
    .filter((index, position, all) => all.indexOf(index) === position)
    .slice(0, 3);
}

function linearFit(values) {
  const n = values.length;
  const meanX = (n - 1) / 2;
  const meanY = values.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0, denominator = 0;
  values.forEach((value, index) => {
    numerator += (index - meanX) * (value - meanY);
    denominator += (index - meanX) ** 2;
  });
  const slope = denominator ? numerator / denominator : 0;
  return { intercept: meanY - slope * meanX, slope, predict: x => meanY - slope * meanX + slope * x };
}

function nextPeriod(label, granularity, steps) {
  const parts = label.split("-").map(Number);
  if (granularity === "month") {
    const date = new Date(Date.UTC(parts[0], parts[1] - 1 + steps, 1));
    return date.toISOString().slice(0, 7);
  }
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + steps));
  return date.toISOString().slice(0, 10);
}


function detectAnomalies(points, series) {
  if (!Array.isArray(points) || points.length < 8) {
    return { status: "insufficient_history", minimumPeriods: 8, findings: [] };
  }
  const findings = [];
  for (let metricIndex = 0; metricIndex < Math.min(series.length, 3); metricIndex++) {
    if (points.some(point => !Array.isArray(point.validCounts) || point.validCounts[metricIndex] !== point.count)) continue;
    const values = points.map(point => Number(point.values[metricIndex]));
    if (values.some(value => !Number.isFinite(value))) continue;
    if (values.length < 8) continue;
    const sorted = [...values].sort((a, b) => a - b);
    const median = sorted.length % 2
      ? sorted[(sorted.length - 1) / 2]
      : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    const deviations = values.map(value => Math.abs(value - median)).sort((a, b) => a - b);
    const mad = deviations.length % 2
      ? deviations[(deviations.length - 1) / 2]
      : (deviations[deviations.length / 2 - 1] + deviations[deviations.length / 2]) / 2;
    let lower = null, upper = null, method = "Modified z-score (median absolute deviation)";
    if (mad > 0) {
      const scores = values.map(value => 0.6745 * (value - median) / mad);
      values.forEach((value, index) => {
        if (Math.abs(scores[index]) >= 3.5) findings.push({
          period: points[index].date, metric: series[metricIndex],
          value: Number(value.toFixed(2)), median: Number(median.toFixed(2)),
          score: Number(scores[index].toFixed(2)),
          direction: value > median ? "above" : "below", method
        });
      });
    } else {
      const q1 = sorted[Math.floor((sorted.length - 1) * 0.25)];
      const q3 = sorted[Math.floor((sorted.length - 1) * 0.75)];
      const iqr = q3 - q1;
      if (iqr > 0) {
        lower = q1 - 1.5 * iqr;
        upper = q3 + 1.5 * iqr;
        method = "Interquartile range (1.5 × IQR)";
        values.forEach((value, index) => {
          if (value < lower || value > upper) findings.push({
            period: points[index].date, metric: series[metricIndex],
            value: Number(value.toFixed(2)), median: Number(median.toFixed(2)),
            lowerFence: Number(lower.toFixed(2)), upperFence: Number(upper.toFixed(2)),
            direction: value > upper ? "above" : "below", method
          });
        });
      }
    }
  }
  return {
    status: "assessed",
    method: "Robust statistical screening of grouped period totals; thresholds depend on the metric distribution.",
    periodsAssessed: points.length,
    findings: findings.slice(0, 30)
  };
}


function buildAnomalyContext(data, headers, categoryIndex, numericIndexes, dateValues, findings) {
  const si=numericIndexes.findIndex(i=>/sales/i.test(headers[i]));
  if(si<0||!findings.some(x=>x.metric===headers[numericIndexes[si]]))return{status:"unavailable",reason:"No flagged Sales metric was identified for product-level investigation."};
  if(categoryIndex<0)return{status:"unavailable",reason:"A suitable product or category column was not detected, so the flagged total cannot be split by product."};
  const ei=numericIndexes.findIndex(i=>/enquir/i.test(headers[i]));
  const dated=data.map((row,i)=>({row,date:dateValues[i]})).filter(x=>x.date),dates=[...new Set(dated.map(x=>x.date))].sort();
  const daily=new Map(dates.map(date=>[date,{sales:new Map(),enquiries:new Map(),salesTotal:0,enquiryTotal:0,salesCount:0,enquiryCount:0}]));
  for(const item of dated){const d=daily.get(item.date),cat=(item.row[categoryIndex]||"(blank)").slice(0,60),sale=numeric(item.row[numericIndexes[si]]);
    if(sale!==null){d.sales.set(cat,(d.sales.get(cat)||0)+sale);d.salesTotal+=sale;d.salesCount++;}
    if(ei>=0){const enq=numeric(item.row[numericIndexes[ei]]);if(enq!==null){d.enquiries.set(cat,(d.enquiries.get(cat)||0)+enq);d.enquiryTotal+=enq;d.enquiryCount++;}}
  }
  const findingsOut=findings.filter(x=>x.metric===headers[numericIndexes[si]]).slice(0,20).map(finding=>{
    const d=daily.get(finding.period),count=dated.filter(x=>x.date===finding.period).length;
    if(!d||d.salesCount!==count)return{period:finding.period,status:"incomplete",reason:"Some Sales values for this date are missing or invalid; product contribution is not reported."};
    const categories=[...d.sales.entries()].map(([label,total])=>{const hist=dates.filter(date=>daily.get(date).sales.has(label)).map(date=>daily.get(date).sales.get(label)).sort((x,y)=>x-y),m=Math.floor(hist.length/2),median=hist.length%2?hist[m]:(hist[m-1]+hist[m])/2;
      return{label,total:Number(total.toFixed(2)),sharePercent:d.salesTotal?Number((total/d.salesTotal*100).toFixed(1)):null,typicalDailyMedian:Number(median.toFixed(2)),observedDays:hist.length,comparedWithMedian:total>median?"above":total<median?"below":"at"};
    }).sort((x,y)=>y.total-x.total).slice(0,8);
    const out={period:finding.period,status:"assessed",categoryColumn:headers[categoryIndex],categoryMeaning:/product/i.test(headers[categoryIndex])?"product":"category",salesColumn:headers[numericIndexes[si]],salesTotal:Number(d.salesTotal.toFixed(2)),topCategory:categories[0]?.label||null,topCategorySharePercent:categories[0]?.sharePercent??null,categories};
    if(ei>=0&&d.enquiryCount===count){const hist=dates.map(date=>daily.get(date).enquiryTotal).sort((x,y)=>x-y),m=Math.floor(hist.length/2),median=hist.length%2?hist[m]:(hist[m-1]+hist[m])/2;
      out.enquiries={column:headers[numericIndexes[ei]],sameDayTotal:Number(d.enquiryTotal.toFixed(2)),historicalDailyMedian:Number(median.toFixed(2)),comparedWithMedian:d.enquiryTotal>median?"above":d.enquiryTotal<median?"below":"at",categoryTotals:[...d.enquiries.entries()].map(([label,total])=>({label,total:Number(total.toFixed(2))})).sort((x,y)=>y.total-x.total).slice(0,8)};
    }else out.enquiries={status:ei>=0?"incomplete":"unavailable",reason:ei>=0?"Enquiry values are incomplete for this date; no same-day comparison is reported.":"No Enquiries column was detected; no same-day enquiry comparison is available."};
    return out;
  });
  return{status:findingsOut.length?"assessed":"unavailable",datePeriodsCompared:dates.length,note:"Product/category shares describe the uploaded records for each date. Product medians use only dates where that product has a recorded row; dates without a row are not assumed to have zero sales. Enquiries and Sales are compared independently; no causal relationship is inferred.",findings:findingsOut};
}

function buildForecast(trendData) {
  const minimumPeriods = 24;
  const holdout = 6;
  if (!trendData || !Array.isArray(trendData.points) || !Array.isArray(trendData.series)) {
    return { status: "unavailable", reason: "A recognised date column and numeric metric are required." };
  }
  const points = trendData.points;
  if (trendData.datePrecisionMixed) {
    return { status: "insufficient_data", periodsAvailable: points.length, minimumPeriods,
      reason: "The date column mixes month-only and full-date values. Use one consistent date format before forecasting." };
  }
  if (trendData.excludedRows > 0) {
    return { status: "insufficient_data", periodsAvailable: points.length, minimumPeriods,
      reason: trendData.excludedRows + " rows have unrecognised dates. Correct or remove those rows before forecasting so the historical series is complete." };
  }
  if (points.length < minimumPeriods) {
    return { status: "insufficient_data", periodsAvailable: points.length, minimumPeriods,
      reason: "At least 24 consecutive dated periods are required. This provides a longer history and six rolling validation periods." };
  }
  const regular = points.every((point, index) => index === 0 || nextPeriod(points[index - 1].date, trendData.granularity, 1) === point.date);
  if (!regular) {
    return { status: "insufficient_data", periodsAvailable: points.length, minimumPeriods,
      reason: "The detected dates contain gaps. This baseline requires consecutive daily or monthly periods; review missing periods before forecasting." };
  }
  const metrics = trendData.series.slice(0, 3).map((name, metricIndex) => {
    if (points.some(point => !Array.isArray(point.validCounts) || point.validCounts[metricIndex] !== point.count)) {
      return { metric: name, status: "unavailable", reason: "At least one period contains missing or invalid values for this metric. Complete the metric data before forecasting." };
    }
    const values = points.map(point => Number(point.values[metricIndex]));
    if (values.length !== points.length || values.some(value => !Number.isFinite(value))) {
      return { metric: name, status: "unavailable", reason: "Some periods have missing or invalid metric values." };
    }
    const trendErrors = [], naiveErrors = [];
    for (let index = values.length - holdout; index < values.length; index++) {
      const training = values.slice(0, index);
      const observed = values[index];
      const fit = linearFit(training);
      trendErrors.push(observed - fit.predict(training.length));
      naiveErrors.push(observed - training[training.length - 1]);
    }
    const mae = errors => errors.reduce((sum, error) => sum + Math.abs(error), 0) / errors.length;
    const trendMae = mae(trendErrors);
    const naiveMae = mae(naiveErrors);
    const useTrend = trendMae < naiveMae && trendMae <= naiveMae * 0.9;
    const selectedModel = useTrend ? "Linear trend" : "Last-period baseline";
    const selectedErrors = useTrend ? trendErrors : naiveErrors;
    const selectedMae = useTrend ? trendMae : naiveMae;
    const denominator = values.slice(-holdout).reduce((sum, value) => sum + Math.abs(value), 0);
    const wapePercent = denominator > 0
      ? Number((selectedErrors.reduce((sum, error) => sum + Math.abs(error), 0) / denominator * 100).toFixed(2))
      : null;
    const validationRmse = Math.sqrt(selectedErrors.reduce((sum, error) => sum + error * error, 0) / selectedErrors.length);
    const fullFit = linearFit(values);
    const forecast = [1, 2, 3].map(step => {
      const raw = useTrend ? fullFit.predict(values.length - 1 + step) : values[values.length - 1];
      const estimate = Math.max(0, raw);
      const band = 1.96 * validationRmse * Math.sqrt(step);
      return {
        period: nextPeriod(points[points.length - 1].date, trendData.granularity, step),
        estimate: Number(estimate.toFixed(2)),
        lower: Number(Math.max(0, estimate - band).toFixed(2)),
        upper: Number((estimate + band).toFixed(2))
      };
    });
    const quality = wapePercent === null ? "not_assessed"
      : wapePercent <= 20 ? "lower_validation_error"
      : wapePercent <= 35 ? "moderate_validation_error" : "high_validation_error";
    return {
      metric: name,
      status: "available",
      model: selectedModel,
      quality,
      validation: {
        holdoutPeriods: holdout,
        method: "Rolling-origin one-step-ahead validation",
        trendMae: Number(trendMae.toFixed(2)),
        naiveMae: Number(naiveMae.toFixed(2)),
        selectedMae: Number(selectedMae.toFixed(2)),
        skillVsNaivePercent: naiveMae > 0 ? Number(((naiveMae - selectedMae) / naiveMae * 100).toFixed(2)) : null,
        wapePercent,
        validationRmse: Number(validationRmse.toFixed(2))
      },
      forecasts: forecast,
      uncertaintyNote: "Indicative ranges are based on six rolling out-of-sample validation errors and widen with forecast horizon. They are not formal prediction intervals or guaranteed limits."
    };
  });
  return {
    status: "available",
    method: "Three-period baseline forecast selected by six-period rolling-origin validation",
    granularity: trendData.granularity,
    historicalPeriods: points.length,
    validationPeriods: holdout,
    minimumPeriods,
    metrics
  };
}
export async function onRequestPost({ request, env }) {
  try {
    if (!env.SESSION_SECRET) return clientJson({ ok: false, message: "Dataset analysis is not configured." }, 503);
    const accountId = await clientFromRequest(request, env);
    if (!accountId) return clientJson({ ok: false, message: "Sign in to your Client Account before analysing a dataset." }, 401);
    const form = await request.formData();
    const file = form.get("file");
    const sourceFileName = form.get("sourceFileName");
    const sourceSheetName = form.get("sourceSheetName");
    if (!(file instanceof File)) return clientJson({ ok: false, message: "Choose a CSV or Excel worksheet to analyse." }, 400);
    if (!file.name.toLowerCase().endsWith(".csv") || (file.type && !["text/csv", "application/vnd.ms-excel", "text/plain", "application/octet-stream"].includes(file.type))) {
      return clientJson({ ok: false, message: "The selected dataset could not be accepted. Please upload a valid CSV or Excel worksheet." }, 415);
    }
    if (file.size < 1 || file.size > MAX_BYTES) return clientJson({ ok: false, message: "The dataset must be between 1 byte and 5 MB." }, 413);
    const text = await file.text();
    if (text.includes("\u0000")) return clientJson({ ok: false, message: "This file does not appear to be a valid text CSV." }, 400);
    let rows;
    try { rows = parseCsv(text.replace(/^\uFEFF/, "")); }
    catch (e) {
      const messages = { ROW_LIMIT: "The dataset exceeds the 25,000-row limit.", CELL_LIMIT: "A cell exceeds the 2,000-character limit.", INVALID_CSV: "The CSV has an unclosed quoted field. Please correct the file and try again." };
      return clientJson({ ok: false, message: messages[e.message] || "The CSV could not be parsed." }, 400);
    }
    if (rows.length < 2) return clientJson({ ok: false, message: "Include a header row and at least one data row." }, 400);
    const headers = rows[0].map((h, i) => (h.trim() || "Column " + (i + 1)).slice(0, 100));
    if (headers.length > MAX_COLUMNS) return clientJson({ ok: false, message: "The dataset exceeds the 100-column limit." }, 400);
    if (new Set(headers.map(h => h.toLowerCase())).size !== headers.length) return clientJson({ ok: false, message: "Column names must be unique. Please rename duplicate headers." }, 400);
    const rawDataRows = rows.slice(1);
    const rowWidthIssues = rawDataRows.filter(row => row.length !== headers.length).length;
    const data = rawDataRows.map(r => headers.map((_, i) => (r[i] ?? "").trim()));

    const columns = headers.map((name, index) => {
      const values = data.map(r => r[index]);
      const nonempty = values.filter(v => v !== "");
      const nums = nonempty.map(numeric);
      const numericCount = nums.filter(v => v !== null).length;
      const isNumeric = nonempty.length > 0 && numericCount / nonempty.length >= 0.9;
      const privateField = /(^|\\b)(name|email|e-mail|phone|mobile|telephone|address|username|user\\s*id|customer\\s*id|client\\s*id|student\\s*id|employee\\s*id|passport|national\\s*id|account\\s*number)(\\b|$)/i.test(name);
      const summary = { name, type: privateField ? "categorical / text" : isNumeric ? "numeric" : "categorical / text", missing: values.length - nonempty.length, distinct: new Set(nonempty).size };
      if (privateField) {
        summary.privacySuppressed = true;
        summary.privacyReason = "The column heading identifies a personal or account field.";
        summary.topValues = [];
      } else if (isNumeric) {
        const sorted = nums.filter(v => v !== null).sort((a, b) => a - b);
        const sum = sorted.reduce((a, b) => a + b, 0);
        summary.numeric = {
          count: sorted.length,
          min: sorted[0],
          max: sorted[sorted.length - 1],
          mean: Number((sum / sorted.length).toFixed(4)),
          median: Number((sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2).toFixed(4))
        };
      } else {
        const counts = new Map();
        for (const v of nonempty) counts.set(v, (counts.get(v) || 0) + 1);
        const hasEmail = nonempty.some(value => /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value));
        const hasPhone = nonempty.some(value => {
          if (dateKey(value)) return false;
          const digits = value.replace(/\D/g, "");
          return digits.length >= 10 && digits.length <= 15;
        });
        summary.privacySuppressed = privateField || hasEmail || hasPhone;
        summary.privacyReason = privateField ? "The column heading identifies a personal or account field."
          : hasEmail && hasPhone ? "Email-address and phone-like values were detected."
          : hasEmail ? "Email-address values were detected."
          : hasPhone ? "Phone-like values were detected." : "";
        summary.topValues = summary.privacySuppressed ? [] : [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([value, count]) => ({ value: value.slice(0, 120), count }));
      }
      return summary;
    });
    const normalizedHeaders = headers.map(h => h.trim().toLowerCase());
    const repeatedHeaderRows = data.filter(row => row.length === normalizedHeaders.length && row.every((value, index) => String(value ?? "").trim().toLowerCase() === normalizedHeaders[index])).length;
    const seen = new Set();
    let duplicates = 0;
    for (const r of data) { const key = JSON.stringify(r); if (seen.has(key)) duplicates++; else seen.add(key); }
    const preview = data.slice(0, 8).map(row => Object.fromEntries(headers.map((header, index) => [
      header, columns[index].privacySuppressed && row[index] ? "[SUPPRESSED]" : row[index]
    ])));
    const dataQuality = buildDataQuality(headers, data, columns, duplicates, repeatedHeaderRows, rowWidthIssues);
    const numericIndexes = selectAnalyticsMetricIndexes(headers, columns);
    const categoryCandidates = columns.map((c, i) => ({ c, i })).filter(x => x.c.type !== "numeric" && x.c.distinct > 1 && x.c.distinct <= 12 && x.c.topValues && !x.c.privacySuppressed);
    const categoryIndex = (categoryCandidates.find(x => /product|category|type|region|channel|segment|status/i.test(x.c.name) && !/date|time|year|month/i.test(x.c.name)) || categoryCandidates.find(x => !/date|time|year|month/i.test(x.c.name)) || categoryCandidates[0])?.i ?? -1;
    let chartData = null;
    if (categoryIndex >= 0 && numericIndexes.length) {
      const groups = new Map();
      for (const row of data) {
        const label = row[categoryIndex] || "(blank)";
        if (!groups.has(label)) groups.set(label, { count: 0, sums: numericIndexes.map(() => 0) });
        const group = groups.get(label);
        group.count++;
        numericIndexes.forEach((columnIndex, seriesIndex) => {
          const value = numeric(row[columnIndex]);
          if (value !== null) group.sums[seriesIndex] += value;
        });
      }
      chartData = {
        category: headers[categoryIndex],
        series: numericIndexes.map(i => headers[i]),
        points: [...groups.entries()].slice(0, 12).map(([label, group]) => ({
          label: label.slice(0, 60),
          count: group.count,
          values: group.sums.map(v => Number(v.toFixed(2)))
        }))
      };
    }
    let trendData = null;
    const dateCandidates = columns.map((c, i) => ({ c, i })).filter(x => x.c.type !== "numeric");
    let dateChoice = null, dateValues = null, bestDateRatio = 0;
    for (const candidate of dateCandidates) {
      const parsed = data.map(row => dateKey(row[candidate.i]));
      const valid = parsed.filter(Boolean).length;
      const ratio = data.length ? valid / data.length : 0;
      const named = /date|time|day|month/i.test(candidate.c.name);
      if (ratio >= 0.8 && (named || ratio > bestDateRatio)) {
        dateChoice = candidate; dateValues = parsed; bestDateRatio = ratio;
        if (named && ratio >= 0.8) break;
      }
    }
    if (dateChoice && numericIndexes.length) {
      const datedRows = data.map((row, i) => ({ key: dateValues[i], row })).filter(x => x.key);
      const datePrecisionMixed = datedRows.some(item => item.key.length !== datedRows[0].key.length);
      const monthOnly = datedRows.length > 0 && datedRows.every(item => item.key.length === 7);
      const granularity = monthOnly ? "month" : "day";
      const groups = new Map();
      for (const item of datedRows) {
        const key = granularity === "month" ? item.key.slice(0, 7) : item.key;
        if (!groups.has(key)) groups.set(key, { count: 0, sums: numericIndexes.map(() => 0), validCounts: numericIndexes.map(() => 0) });
        const group = groups.get(key);
        group.count++;
        numericIndexes.forEach((columnIndex, seriesIndex) => {
          const value = numeric(item.row[columnIndex]);
          if (value !== null) {
            group.sums[seriesIndex] += value;
            group.validCounts[seriesIndex]++;
          }
        });
      }
      trendData = {
        dateColumn: dateChoice.c.name,
        granularity,
        datePrecisionMixed,
        excludedRows: data.length - datedRows.length,
        series: numericIndexes.map(i => headers[i]),
        points: [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-240).map(([date, group]) => ({
          date, count: group.count, values: group.sums.map(v => Number(v.toFixed(2))), validCounts: group.validCounts
        }))
      };
    }
    if (trendData) {
      trendData.anomalies = detectAnomalies(trendData.points, trendData.series);
      trendData.anomalyContext = trendData.anomalies.status === "assessed"
        ? buildAnomalyContext(data, headers, categoryIndex, numericIndexes, dateValues, trendData.anomalies.findings)
        : { status: "unavailable", reason: "Anomaly screening did not produce findings for investigation." };
    }
    return clientJson({
      ok: true,
      analysis: {
        fileName: String(sourceFileName || file.name).slice(0, 160),
        sourceSheetName: String(sourceSheetName || "").slice(0, 100),
        rows: data.length,
        columnCount: headers.length,
        duplicateRows: duplicates,
        dataQuality,
        qualityFlags: { repeatedHeaderRows, rowWidthIssues, privacySuppressedColumns: columns.filter(column => column.privacySuppressed).map(column => ({ name: column.name, reason: column.privacyReason })) },
        preview,
        columnSummaries: columns,
        chartData,
        trendData,
        forecastData: buildForecast(trendData)
      },
      notice: "Analysis was computed from the selected dataset in memory. The uploaded source file was not saved. Review column types and data quality before using the results."
    });
  } catch {
    return clientJson({ ok: false, message: "Dataset analysis could not be completed. Please check the CSV and try again." }, 500);
  }
}
