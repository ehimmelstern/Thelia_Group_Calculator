//----------------------------------------------------TOGGLE BETWEEN PAGES--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------

'use strict';

//----------------------------------------------------PRICE DATA LOADING--------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Each calculator's price tables live in data/<section>.json and are fetched the first time
// that calculator is opened (or used). Sections: discount, kitchen, bathroom, door, floor.
// NOTE: the page must be served over http(s) (e.g. GitHub Pages); opening index.html straight
// from disk (file://) blocks these requests in most browsers.
const PriceData = (() => {
  const appliers = {};       // section -> function that copies the JSON into the calculator's variables
  const loaded = {};         // section -> true once applied
  const pending = {};        // section -> in-flight Promise
  const waiting = {};        // section -> Set of functions to re-run once the data arrives

  function register(section, applyFn) {
    appliers[section] = applyFn;
  }

  function showLoadError(section) {
    let banner = document.getElementById('price-data-error');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'price-data-error';
      banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;padding:10px 16px;' +
        'background:#b00020;color:#fff;font-weight:bold;text-align:center;';
      document.body.appendChild(banner);
    }
    banner.textContent = `Could not load the ${section} price list. Check your connection and refresh the page.`;
  }

  function load(section) {
    if (loaded[section]) return Promise.resolve();
    if (!pending[section]) {
      pending[section] = fetch(`data/${section}.json`, { cache: 'no-cache' }) // always revalidate so a price update shows at once
        .then(res => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .then(data => {
          appliers[section](data);
          loaded[section] = true;
          const fns = waiting[section] || new Set();
          delete waiting[section];
          fns.forEach(fn => fn());
        })
        .catch(err => {
          delete pending[section];
          console.error(`Failed to load price data for "${section}":`, err);
          showLoadError(section);
          throw err;
        });
    }
    return pending[section];
  }

  // Returns true when the section's data is ready. Otherwise starts loading it, queues `rerun`
  // to be called once it arrives, and returns false so the caller can stop for now.
  function ready(section, rerun) {
    if (loaded[section]) return true;
    if (rerun) (waiting[section] = waiting[section] || new Set()).add(rerun);
    load(section).catch(() => {});
    return false;
  }

  return { register, load, ready };
})();

// Calculator Switching Logic
let activeCalculatorId = 'kitchen-calculator'; // default
function switchCalculator(toId) {
  document.querySelectorAll('.calculator-section').forEach(section => {
    section.style.display = section.id === toId ? 'block' : 'none';
  });
  activeCalculatorId = toId;
}
function getActiveCalculatorId() {
  return activeCalculatorId;
}
function showCalculator(type) {
  switchCalculator(`${type}-calculator`);
  PriceData.load(type).catch(() => {}); // fetch this calculator's price list the first time it is opened
  // ✅ Optional: update nav button styling
  document.querySelectorAll('.nav-button').forEach(btn => btn.classList.remove('active'));
  const activeBtn = document.querySelector(`.nav-button[onclick*="${type}"]`);
  if (activeBtn) activeBtn.classList.add('active');

  console.log('Active Calculator:', CalculatorUtils.getActiveCalculatorId());
}

//GET ACTIVE CALCULATOR PAGE
const CalculatorUtils = (() => {
  function getActiveCalculatorIdWrapper() {
    return getActiveCalculatorId(); // uses the global tracker
  }

  function getActiveCalculatorSection() {
    const id = getActiveCalculatorIdWrapper();
    return id ? document.getElementById(id) : null;
  }
  
  function getWarningEl() {
    const id = getActiveCalculatorId();
    return document.getElementById(id ? `${id}-warning` : 'calculator-warning');
  }
  function showGlobalWarning(message) {
    const warning = getWarningEl();
    if (warning) { warning.textContent = message; warning.style.display = 'block'; }
  }
  function clearGlobalWarning() {
    const warning = getWarningEl();
    if (warning) { warning.textContent = ''; warning.style.display = 'none'; }
  }
  function showSectionError(fieldId, message) {
    const field = document.getElementById(fieldId);
    const activeSection = getActiveCalculatorSection();
    if (!field || !activeSection || !activeSection.contains(field)) return;
    field.classList.add('error-field');
    const errorMsg = document.createElement('div');
    errorMsg.className = 'section-error';
    errorMsg.textContent = message;
    if (!field.nextElementSibling || !field.nextElementSibling.classList.contains('section-error')) {
      field.parentNode.insertBefore(errorMsg, field.nextSibling);
    }
  }
  function clearSectionErrors() {
    const activeSection = getActiveCalculatorSection();
    if (!activeSection) return;
    activeSection.querySelectorAll('.error-field').forEach(el => el.classList.remove('error-field'));
    activeSection.querySelectorAll('.section-error').forEach(el => el.remove());
  }
  
  
  // ✅ Export public methods
  return {
    getActiveCalculatorId: getActiveCalculatorIdWrapper,
    getActiveCalculatorSection,
    showGlobalWarning,
    clearGlobalWarning,
    showSectionError,
    clearSectionErrors
  };
})();

// ----------------------- FORMAT PRICE RESULTS ---------------------------

function formatShortCurrency(value) {
  if (value >= 1000) {
    const short = Math.ceil(value / 100) / 10; // round up to 1 decimal place
    return `${short.toFixed(1)}K`;
  }
  return value.toFixed(2);
}

function fmt(value) {
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

//----------------------------------------------------DISCOUNT CALCULATOR C0DE-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
//Euro <> Dollar conversion
const euroField = document.getElementById('euro-price');
const dollarField = document.getElementById('dollar-price');
const dollarConversionRate = 1.17;
let activeField = null;

// Track which field is being edited
euroField.addEventListener('focus', () => activeField = 'euro');
dollarField.addEventListener('focus', () => activeField = 'dollar');

// Euro → Dollar
euroField.addEventListener('input', function () {
  if (activeField !== 'euro') return;

  const euroValue = parseFloat(this.value);
  if (!isNaN(euroValue)) {
    dollarField.value = (euroValue * dollarConversionRate).toFixed(2);
  } else {
    dollarField.value = '';
  }
});

// Dollar → Euro
dollarField.addEventListener('input', function () {
  if (activeField !== 'dollar') return;

  const dollarValue = parseFloat(this.value);
  if (!isNaN(dollarValue)) {
    euroField.value = (dollarValue / dollarConversionRate).toFixed(2);
  } else {
    euroField.value = '';
  }
});

//Calculator Discount Logic
// Price data for this calculator lives in data/discount.json and is loaded when the tab is opened.
let discountMatrix, retailMultipliers, designerMultipliers, builderMultipliers, dutyBrandMultipliers;
PriceData.register('discount', d => {
  ({ discountMatrix, retailMultipliers, designerMultipliers, builderMultipliers, dutyBrandMultipliers } = d);
});






function calculateDiscountedPrice() {
  if (!PriceData.ready('discount', calculateDiscountedPrice)) return; // price data still loading; re-runs when it arrives
  const dealerLevel = document.getElementById('dealer-level').value;
  const brand = document.getElementById('brand').value;
  const euroInput = parseFloat(document.getElementById('euro-price').value);
  const dollarInput = parseFloat(document.getElementById('dollar-price').value);

  // Validate inputs
  if (!dealerLevel || !brand) return;

  const discountRate = discountMatrix[dealerLevel]?.[brand] ?? 0;
  const discountLabel = `${Math.round(discountRate * 100)}%`;

  // Determine base price
  const basePrice = isNaN(euroInput) ? 0 : euroInput * dollarConversionRate;

  // Calculate discounted price
  const discountedPrice = basePrice * (1 - discountRate);

  // ✅ Calculate Estimated Duties (brand-specific import duty multipliers)
  const dutyMultiplier = dutyBrandMultipliers[brand] ?? 0.5;
  const estimatedDuties = euroInput * dutyMultiplier * customDutiesRate;
  
  // ✅ Calculate Retail MSRP
  const retailMultiplier = retailMultipliers[brand] ?? 1;
  const retailMSRP = basePrice * retailMultiplier;
  
    // ✅ Calculate Designer MSRP
  const designerMultiplier = designerMultipliers[brand] ?? 1;
  const designerMSRP = basePrice * designerMultiplier;
  
      // ✅ Calculate Builder MSRP
  const builderMultiplier = builderMultipliers[brand] ?? 1;
  const builderMSRP = basePrice * builderMultiplier;
  

  

  // ✅ Update UI
  document.querySelector('.discount-level strong').textContent = `Discount: ${discountLabel}`;
  document.getElementById('discount-total').textContent = `$${fmt(discountedPrice)}`;
  document.getElementById('retail-MSRP').textContent = `$${fmt(retailMSRP)}`;
  document.getElementById('designer-MSRP').textContent = `$${fmt(designerMSRP)}`;
  document.getElementById('builder-MSRP').textContent = `$${fmt(builderMSRP)}`;
  document.getElementById('catalog-custom-duties-total').textContent = `+$${fmt(estimatedDuties)}`;
}

['dealer-level', 'brand', 'euro-price', 'dollar-price'].forEach(id => {
  ['input', 'change'].forEach(evt =>
    document.getElementById(id).addEventListener(evt, calculateDiscountedPrice)
  );
});
  

//---------------------------------------------------------KITCHEN CODE-----------------------------------------------------------------------------------------------------------------------------------------------------------------------

// Build repeated dropdown options programmatically
// Clears any pre-existing non-placeholder options first to avoid duplicates with HTML fallbacks.
function buildPriceListSelect(id) {
  const sel = document.getElementById(id);
  if (!sel) return;
  Array.from(sel.options).filter(o => o.value !== '').forEach(o => o.remove());
  for (let i = 0; i <= 10; i++) {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = `Price List ${i}`;
    sel.appendChild(opt);
  }
}
function buildStyleSelect(id) {
  const sel = document.getElementById(id);
  if (!sel) return;
  Array.from(sel.options).filter(o => o.value !== '').forEach(o => o.remove());
  [['handles', 'Handles'], ['profiles', 'Profiles']].forEach(([val, label]) => {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    sel.appendChild(opt);
  });
}

['overall-finish', 'base-finish', 'wall-finish', 'column-finish',
 'stack-finish', 'shelf-finish', 'appliance-finish', 'island-finish']
  .forEach(buildPriceListSelect);

['overall-style', 'base-style', 'wall-style', 'column-style',
 'stack-style', 'appliance-style', 'island-style']
  .forEach(buildStyleSelect);

//UPDATE FINISH AND HANDLE TYPE BASED ON OVERALL ANSWER
// Sync Finish Level from Overall Settings
  document.getElementById('overall-finish').addEventListener('change', function () {
    const value = this.value;
    const finishFields = [
      'base-finish',
      'wall-finish',
      'column-finish',
      'stack-finish',
      'shelf-finish',
      'appliance-finish',
      'island-finish'
    ];
    finishFields.forEach(id => {
      const field = document.getElementById(id);
      if (field) field.value = value;
    });
  });

  // Sync Handles or Profiles from Overall Settings
  document.getElementById('overall-style').addEventListener('change', function () {
    const value = this.value;
    const styleFields = [
      'base-style',
      'wall-style',
      'column-style',
      'stack-style',
      'appliance-style',
      'island-style'
    ];
    styleFields.forEach(id => {
      const field = document.getElementById(id);
      if (field) field.value = value;
    });
  });



//RESET BUTTONS LOGIC
//Reset all Inputs
function resetAllInputs(scopeId, priceId) {
  const container = document.getElementById(scopeId);

  // ✅ Reset all inputs and selects
  const inputs = container.querySelectorAll('input, select');
  inputs.forEach(input => {
    if (input.id === 'dealer-type') return; // Skip kitchen SALE GROUP
    if (input.id === 'floor-dealer-type') return; // Skip floor SALE GROUP
    if (input.type === 'checkbox' || input.type === 'radio') {
      input.checked = false;
    } else {
      input.value = '';
    }
  });

  // ✅ Reset all breakdown values
  container.querySelectorAll('.breakdown-row span:last-child').forEach(span => {
    span.textContent = '$0.00';
  });

  // ✅ Reset total price
  const priceOutput = document.getElementById(priceId);
  if (priceOutput) priceOutput.textContent = '$0.00';

  // ✅ Hide finish wrappers if present
  const standardFinish = container.querySelector('#standard-finish-wrapper');
  const patinaFinish = container.querySelector('#patina-finish-wrapper');
  if (standardFinish) standardFinish.style.display = 'none';
  if (patinaFinish) patinaFinish.style.display = 'none';

  // ✅ Clear warnings
  CalculatorUtils.clearGlobalWarning();
  CalculatorUtils.clearSectionErrors();
  if (typeof clearFloorError === 'function') clearFloorError();
  if (typeof clearFloorFieldErrors === 'function') clearFloorFieldErrors();
}

function resetFinishLevels(scopeId, priceId) {
  const container = document.getElementById(scopeId);
  const finishFields = container.querySelectorAll('[id$="-finish"]');
  finishFields.forEach(field => field.value = '');

  container.querySelectorAll('.breakdown-row span:last-child').forEach(span => {
    span.textContent = '$0.00';
  });

  document.getElementById(priceId).textContent = '$0.00';

  CalculatorUtils.clearGlobalWarning();
  CalculatorUtils.clearSectionErrors();
}

function resetLinearInches(scopeId, priceId) {
  const container = document.getElementById(scopeId);

  // ✅ Define field patterns per calculator type
  const fieldPatterns = {
    'floor-calculator': ['floor-sqft'],
    'kitchen-calculator': ['inches', 'panels', 'panel'],
    // Add more calculators here as needed
    // 'bath-calculator': ['depth', 'height'],
    // 'closet-calculator': ['hanger', 'shelf']
  };

  // ✅ Determine which patterns to use
  const patterns = fieldPatterns[scopeId] || [];

  // ✅ Build selector string
  const selector = patterns.map(p => `input[id*="${p}"]`).join(', ');
  const linearFields = selector ? container.querySelectorAll(selector) : [];

  // ✅ Reset matching fields
  linearFields.forEach(field => field.value = '');

  // ✅ Reset breakdown values
  container.querySelectorAll('.breakdown-row span:last-child').forEach(span => {
    span.textContent = '$0.00';
  });

  // ✅ Reset total price
  const priceOutput = document.getElementById(priceId);
  if (priceOutput) priceOutput.textContent = '$0.00';

  // ✅ Clear warnings
  CalculatorUtils.clearGlobalWarning();
  CalculatorUtils.clearSectionErrors();
  if (typeof clearFloorError === 'function') clearFloorError();
  if (typeof clearFloorFieldErrors === 'function') clearFloorFieldErrors();
}

//CALCULATOR LOGIC
// Price data for this calculator lives in data/kitchen.json and is loaded when the tab is opened.
let pricingHandles, pricingProfiles, shelfPrices, fridgePanels, countertopPrices, waterfallPrices, backsplashPrices, toekickPrice, profilePrice, lightingPrice, transformerPrice, STR_BaseRate, STR_WallRate, STR_ColumnRate, dealerMultipliersNovacucina, smallerMultipliersNovacucina;
PriceData.register('kitchen', d => {
  ({ pricingHandles, pricingProfiles, shelfPrices, fridgePanels, countertopPrices, waterfallPrices, backsplashPrices, toekickPrice, profilePrice, lightingPrice, transformerPrice, STR_BaseRate, STR_WallRate, STR_ColumnRate, dealerMultipliersNovacucina, smallerMultipliersNovacucina } = d);
});


//nst dishwasherPanels = [4.766, 5.418, 6.048, 8.878, 11.418, 15.748, 18.917, 22.376, 24.191, 27.335, 36.939];




const customDutiesRate = 0.10; // number to be applied pre-discount. 
const bufferLOW = 1.15;
const bufferHIGH = 1.3;


// Helper to get pricing array
function getPricing(style) {
  return style === 'handles' ? pricingHandles : pricingProfiles;
}

// Helper to get value from dropdown
function getDropdownValue(id) {
  const el = document.getElementById(id);
  return el ? el.value : '';
}


//automatically set backsplash material to be the same as the countertop material
document.getElementById('countertop-material').addEventListener('change', function () {
  const selectedMaterial = this.value;
  const backsplashDropdown = document.getElementById('backsplash-material');
  backsplashDropdown.value = selectedMaterial;
  const waterfallDropdown = document.getElementById('waterfall-material');
  waterfallDropdown.value = selectedMaterial;
});

//show/hide logic for island back panel material
document.getElementById('island-configuration').addEventListener('change', function () {
  const config = this.value;
  const backPanelField = document.getElementById('back-panel-material');
  backPanelField.style.display = config === '1-sided' ? 'block' : 'none';
});

// MAIN CALCULATOR FUNCTION
function calculateTotalPrice() {
  if (!PriceData.ready('kitchen', calculateTotalPrice)) return; // price data still loading; re-runs when it arrives
  
  CalculatorUtils.clearGlobalWarning();
  CalculatorUtils.clearSectionErrors();
  let hasError = false;

  let total = 0;

  // Get style
  const baseStyle = getDropdownValue('base-style');
  const wallStyle = getDropdownValue('wall-style');
  const columnStyle = getDropdownValue('column-style');
  const stackStyle = getDropdownValue('stack-style');
  const islandStyle = getDropdownValue('island-style');
  const applianceStyle = getDropdownValue('appliance-style');

  // Get price of specific style
  const basePricing = getPricing(baseStyle);
  const islandPricing = islandStyle ? getPricing(islandStyle) : null;
  const wallPricing = getPricing(wallStyle);
  const columnPricing = getPricing(columnStyle);
  const stackPricing = getPricing(stackStyle);
  const dishwasherPricing = getPricing(applianceStyle);
  
  // Get Level
  const baseLevel = parseInt(getDropdownValue('base-finish'));
  const wallLevel = parseInt(getDropdownValue('wall-finish'));
  const columnLevel = parseInt(getDropdownValue('column-finish'));
  const stackLevel = parseInt(getDropdownValue('stack-finish'));
  const islandLevel = parseInt(getDropdownValue('island-finish'));
  const applianceLevel = parseInt(getDropdownValue('appliance-finish'));
  const shelfLevel = parseInt(getDropdownValue('shelf-finish'));
  const countertopMaterial = document.getElementById('countertop-material').value;
  const backsplashMaterial = document.getElementById('backsplash-material').value;
  const waterfallMaterial = getDropdownValue('waterfall-material');


  // Get User Input for Linear Inches
  const baseInches = parseFloat(getDropdownValue('base-inches')) || 0;
  const wallInches = parseFloat(getDropdownValue('wall-inches')) || 0;
  const columnInches = parseFloat(getDropdownValue('column-inches')) || 0;
  const stackInches = parseFloat(getDropdownValue('stack-inches')) || 0;
  const islandInches = parseFloat(document.getElementById('island-inches').value) || 0;
  const shelfInches = parseFloat(getDropdownValue('shelf-inches')) || 0;
  const lightingInches = parseFloat(getDropdownValue('lighting-inches')) || 0;
  const countertopSqIn = parseFloat(getDropdownValue('countertop-sqin')) || 0;
  const waterfallSqIn = parseFloat(getDropdownValue('waterfall-sqin')) || 0;
  const backsplashSqIn = parseFloat(getDropdownValue('backsplash-sqin')) || 0;
  const dishwasherCount = parseInt(getDropdownValue('dishwasher-panels')) || 0;

  
  // Base Units Calculations 
  const baseUncovered = parseFloat(getDropdownValue('base-uncovered')) || 0;
  const baseLeMans = getDropdownValue('base-le-mans') === 'yes';
  const baseCornerUnits = parseInt(document.getElementById('base-corner-units').value) || 0;
  const baseCornerUnitsPrice = !isNaN(baseCornerUnits) ? basePricing.baseCorner[baseLevel] * baseCornerUnits : 0; //corner unit pricing
  const baseNetInches = Math.max(0, baseInches - baseUncovered - (baseCornerUnits * 72.45)); //adjusted net inches exl. island base cabinets
  const basePrice = !isNaN(baseLevel) ? (basePricing.base[baseLevel] * baseNetInches) : 0; 
  
  //island logic
  const islandConfig = document.getElementById('island-configuration').value;
  const backPanelMaterial = document.getElementById('back-panel-material').value;
  let islandPrice = 0;
  if (islandInches > 0 && islandStyle && islandPricing) {
    const baseRate = islandPricing.islandBase[islandLevel] || 0;
    if (islandConfig === '2-sided') {
      islandPrice = baseRate * islandInches * 2;
    } else if (islandConfig === '1-sided') {
      const panelSqIn = islandInches * 30;
      let panelRate = 0;
      if (!isNaN(parseInt(backPanelMaterial))) {
        // Material is a price list level (0–10)
        panelRate = fridgePanels[islandLevel] || 0;
      } else {
        // Material is a specialty finish
        panelRate = countertopPrices[backPanelMaterial] || 0;
      }
      islandPrice = (baseRate * islandInches) + (panelSqIn * panelRate);
    }
  }
 
  const baseTotal = basePrice + baseCornerUnitsPrice + islandPrice; // incl. island base cabinets
  const leMansBaseTotal = baseLeMans && !isNaN(baseLevel) ? basePricing.leMansBase[baseLevel] * baseCornerUnits: 0;

  // Wall Units
  const wallUncovered = parseFloat(getDropdownValue('wall-uncovered')) || 0;
  const wallNetInches = Math.max(0, wallInches - wallUncovered);
  const wallTotal = !isNaN(wallLevel) ? wallPricing.wall[wallLevel] * wallNetInches : 0;

  // Columns
  const columnCornerUnits = parseInt(document.getElementById('column-corner-units').value) || 0;
  const columnCornerUnitsPrice = !isNaN(columnCornerUnits) ? columnPricing.columnCorner[columnLevel] * columnCornerUnits : 0; //corner unit pricing
  const columnNetInches = Math.max(0, columnInches - (columnCornerUnits * 20.67)); //adjusted net inches
  
  const columnTotal = !isNaN(columnLevel) ? columnPricing.columns[columnLevel] * columnNetInches + columnCornerUnitsPrice: 0; //total column pricing including corner units
  
  const columnLeMans = getDropdownValue('column-le-mans') === 'yes';
  const leMansColumnTotal = columnLeMans && !isNaN(columnLevel) ? columnPricing.leMansColumn[columnLevel] * columnCornerUnits: 0; //le mans corner accessory pricing

  // Stack Cabinets
  const stackTotal = !isNaN(stackLevel) ? stackPricing.stack[stackLevel] * stackInches : 0;
  
  // Countertop & Backsplash 
  const countertopTotal = countertopSqIn > 0 ? countertopSqIn * countertopPrices[countertopMaterial] : 0;
  
  //Waterfall
  let waterfallTotal = 0;
  if (countertopMaterial === 'glass' && waterfallMaterial === 'glass matte' && waterfallSqIn > 0) {
    CalculatorUtils.showSectionError('waterfall-material', 'Waterfall is not available in Glass Matte finish. Please adjust your selection.');
    hasError = true;
  } else if (waterfallSqIn > 0 && waterfallMaterial) {
    let waterfallRate = 0;
    if (waterfallMaterial === 'Same as Base') {
      waterfallRate = fridgePanels[baseLevel] || 0;
    } else {
      waterfallRate = waterfallPrices[waterfallMaterial] || 0;
    }
    waterfallTotal = waterfallSqIn * waterfallRate;
  }
  
  const backsplashTotal = backsplashSqIn > 0 ? backsplashSqIn * backsplashPrices[backsplashMaterial] : 0;
  const surfaceTotal = countertopTotal + waterfallTotal + backsplashTotal;
  
  const dishwasherTotal = !isNaN(dishwasherCount) ? dishwasherPricing.dishwasher[applianceLevel]*dishwasherCount : 0;

  const fridgeSqIn = parseFloat(getDropdownValue('fridge-panel')) || 0;
  const fridgeTotal = !isNaN(applianceLevel) ? fridgeSqIn * fridgePanels[applianceLevel] : 0;
  
  // Shelves
  const shelfTotal = !isNaN(shelfLevel) ? shelfInches * shelfPrices[shelfLevel] : 0;

  // Lighting & Transformers
  const lightingTotal = lightingInches * lightingPrice;
  
  const transformers = Math.ceil(lightingInches / 60);
  const transformerTotal = transformers * transformerPrice;
  document.getElementById('transformer-count').textContent = transformers;

  // Profiles & Toe Kicks
  let toekickIslandInches = 0;
  if (islandConfig === '2-sided') {
    toekickIslandInches = islandInches * 2;
  } else if (islandConfig === '1-sided') {
    toekickIslandInches = islandInches;
  }
  const toeKickInches = Math.ceil((baseInches + columnInches + toekickIslandInches) * 1.2);
  const toeKickTotal = toeKickInches * toekickPrice;  
  
  let profileInches = 0;
  if (baseStyle === 'profiles') {
    profileInches += baseInches;
  }
  if (columnStyle === 'profiles') {
    profileInches += columnInches;
  }
  if (islandStyle === 'profiles') {
    profileInches += islandInches;
  }
  const profileTotalInches = Math.ceil(profileInches * 1.2);
  const profileTotal = profileTotalInches * profilePrice;

  // GROUPED TOTALS
  //Cabinet Total
  let cabinetTotal = 0;

  // Base Units
  if (baseInches > 0 && baseStyle) {
    cabinetTotal += basePrice + baseCornerUnitsPrice;
  } else if (baseInches > 0 && !baseStyle) {
    CalculatorUtils.showSectionError('base-style', 'Please select "Handles or Profiles" for Base Units.');
    hasError = true;
  }
  
  if (islandInches > 0 && islandStyle) {
    cabinetTotal += islandPrice;
  } else if (islandInches > 0 && !islandStyle) {
    CalculatorUtils.showSectionError('island-style', 'Please select "Handles or Profiles" for Island Cabinets.');
    hasError = true;
  }

  // Wall Units
  if (wallInches > 0 && wallStyle) {
    cabinetTotal += wallTotal;
  } else if (wallInches > 0 && !wallStyle) {
    CalculatorUtils.showSectionError('wall-style', 'Please select "Handles or Profiles" for Wall Units.');
     hasError = true;
  }

  // Columns
  if (columnInches > 0 && columnStyle) {
    cabinetTotal += columnTotal;
  } else if (columnInches > 0 && !columnStyle) {
    CalculatorUtils.showSectionError('column-style', 'Please select "Handles or Profiles" for Columns.');
    hasError = true;
  }

  // Stack Cabinets
  if (stackInches > 0 && stackStyle) {
    cabinetTotal += stackTotal;
  } else if (stackInches > 0 && !stackStyle) {
    CalculatorUtils.showSectionError('stack-style', 'Please select "Handles or Profiles" for Stack Cabinets.');
    hasError = true;
  }
  
  
  //STR Add On Calculations
  const internalBoxFinish = getDropdownValue('internal-box-finish');
  let internalBoxTotal = 0;

  if (internalBoxFinish === 'No') {
    const baseSTR = baseNetInches * STR_BaseRate;
    const wallSTR = wallInches * STR_WallRate;
    const columnSTR = columnInches * STR_ColumnRate;
    internalBoxTotal = baseSTR + wallSTR + columnSTR;
    cabinetTotal += internalBoxTotal;
  }

  //Corner Accessory Total
  if (baseInches > 0 && baseStyle && baseLeMans && baseCornerUnits > 0) {
    cabinetTotal += leMansBaseTotal;
  } else if (baseInches > 0 && baseLeMans && (!baseStyle || baseCornerUnits === 0)) {
    if (!baseStyle) {
      CalculatorUtils.showSectionError('base-style', 'Handles or Profiles required for Le Mans Base Corner.');
    }
    if (baseCornerUnits === 0) {
      CalculatorUtils.showSectionError('base-corner-units', 'Please enter the number of base corner units if Le Mans Corner is selected.');
    }
    hasError = true;
  }
  
  if (columnInches > 0 && columnStyle && columnLeMans && columnCornerUnits > 0) {
    cabinetTotal += leMansColumnTotal;
  } else if (columnInches > 0 && columnLeMans && (!columnStyle || columnCornerUnits === 0)) {
    if(!columnStyle) {
      CalculatorUtils.showSectionError('column-style', 'Handles or Profiles required for Le Mans Column Corner.');
    }
    if(columnCornerUnits ===0) {
      CalculatorUtils.showSectionError('column-corner-units', 'Please enter the number of column corner units if Le Mans Corner is selected.');
    }
    hasError = true;
  }

  //Appliance Panel Total
  if (dishwasherCount > 0 && !isNaN(applianceLevel)) {
    cabinetTotal += dishwasherTotal;
  } else if (dishwasherCount > 0 && !applianceLevel) {
    CalculatorUtils.showSectionError('appliance-finish', 'Finish level required for Dishwasher Panels.');
     hasError = true;
  }
  
  if (fridgeSqIn > 0 && !isNaN(applianceLevel)) {
    cabinetTotal += fridgeTotal;
  } else if (fridgeSqIn > 0 && !applianceLevel) {
    CalculatorUtils.showSectionError('appliance-finish', 'Finish level required for Fridge Panel.');
     hasError = true;
  }

  const lightingCombinedTotal = lightingTotal + transformerTotal;
  const profilesToeKicksTotal = profileTotal + toeKickTotal;
  cabinetTotal += profilesToeKicksTotal;

  if (hasError) {
    CalculatorUtils.showGlobalWarning('Missing information: Please correct the missing selections to calculate your estimate.');
    document.getElementById('kitchen-price-result').textContent = '$0.00';
    return;
  }
  
  //Adds low and high buffer to cabinet price
  const cabinetPointHIGH = cabinetTotal * bufferHIGH; 
  const cabinetPointLOW = cabinetTotal * bufferLOW; 
  
  //total point price pre-duties considering both low and high buffer
  const totalPointHIGH = cabinetPointHIGH + internalBoxTotal + shelfTotal + lightingCombinedTotal + surfaceTotal; 
  const totalPointLOW = cabinetPointLOW + internalBoxTotal + shelfTotal + lightingCombinedTotal + surfaceTotal; 
  
  //calculate custom duties for both low and high price range AND convert it to dollars.
  const dutiesPriceHIGH = totalPointHIGH * 0.5 * 0.95 * customDutiesRate * dollarConversionRate;
  const dutiesPriceLOW  = totalPointLOW  * 0.5 * 0.95 * customDutiesRate * dollarConversionRate;
  
  // Adjust Price based on SALE GROUP Level AND automatically converts to dollars. 
  
  //DIFFERENT RESELL VALUE FOR COUNTERTOPS & LIGHTING
  
  function applyDealerAdjustmentKitchen(value, dealerType) {
    const multiplier = dealerMultipliersNovacucina[dealerType] ?? 1;
    return value * multiplier;
  }
  
  function applySMALLDealerAdjustmentKitchen(value, dealerType) {
    const countertopMultiplier = smallerMultipliersNovacucina[dealerType] ?? 1;
    return value * countertopMultiplier;
  }
  
  const dealerType = document.getElementById('dealer-type').value;

  // Adjust Prices based on SALE GROUP & CONVERTS TO DOLLARS
  const adjustedCabinetHIGH = applyDealerAdjustmentKitchen(cabinetPointHIGH, dealerType);
  const adjustedCabinetLOW = applyDealerAdjustmentKitchen(cabinetPointLOW, dealerType);  
  const adjustedInternalBoxTotal = applyDealerAdjustmentKitchen(internalBoxTotal, dealerType); //VERIFY THAT THIS GETS ADDED TO BASE CABINETS
  const adjustedShelfTotal = applyDealerAdjustmentKitchen(shelfTotal, dealerType);
  const adjustedLightingTotal = applySMALLDealerAdjustmentKitchen(lightingCombinedTotal, dealerType); //DIFFERENT RESELL VALUE FOR LIGHTING
  const adjustedSurfaceTotal = applySMALLDealerAdjustmentKitchen(surfaceTotal, dealerType); //DIFFERENT RESELL VALUE FOR COUNTERTOPS
  
  //calculate GRAND TOTAL with adjusted prices
  const grandTotalHIGH = adjustedCabinetHIGH + adjustedInternalBoxTotal + adjustedShelfTotal + adjustedLightingTotal + adjustedSurfaceTotal + dutiesPriceHIGH;
  const grandTotalLOW = adjustedCabinetLOW + adjustedInternalBoxTotal + adjustedShelfTotal + adjustedLightingTotal + adjustedSurfaceTotal + dutiesPriceLOW;
  
  const kitchenDealerGroup = document.getElementById("dealer-type")?.value || "none";
  const kitchenCurrencySymbol = kitchenDealerGroup === "none" ? "€" : "$";

  
  //Display Grand Total Range
  document.getElementById('kitchen-price-result').textContent = `${kitchenCurrencySymbol}${formatShortCurrency(grandTotalLOW)} – ${kitchenCurrencySymbol}${formatShortCurrency(grandTotalHIGH)}`;
  
  // Breakdown
  const breakdownContainer = document.getElementById('price-breakdown');
  breakdownContainer.innerHTML = ''; // displays breakdown
  
  const groupedBreakdown = {
    'Cabinets': [adjustedCabinetLOW, adjustedCabinetHIGH],
    'Countertop & Backsplash': adjustedSurfaceTotal,
    'Shelves': adjustedShelfTotal,
    'Lighting': adjustedLightingTotal,
  };
  
  Object.entries(groupedBreakdown).forEach(([label, values]) => {
    const row = document.createElement('div');
    row.className = 'breakdown-row';
    
    if(label=== 'Cabinets'){
      row.innerHTML = `<span>${label}</span><span>${kitchenCurrencySymbol}${formatShortCurrency(values[0])} – ${kitchenCurrencySymbol}${formatShortCurrency(values[1])}</span>`;
    } else {
       row.innerHTML = `<span>${label}</span><span>${kitchenCurrencySymbol}${formatShortCurrency(values)}</span>`;
    }
    breakdownContainer.appendChild(row);
  });
  
  //Update Custom Duties Line independent of discount lelvel
  const dutiesRow = document.createElement('div');
  dutiesRow.className = 'breakdown-row';
  dutiesRow.innerHTML = `<span>Estimated Custom Duties</span><span>$${formatShortCurrency(dutiesPriceLOW)} –  $${formatShortCurrency(dutiesPriceHIGH)}</span>`;
  breakdownContainer.appendChild(dutiesRow);
}
  
  

  
//CALCULATE AUTOMATICALLY
function debounce(fn, delay = 3) {
  let timeout;
  return function () {
    clearTimeout(timeout);
    timeout = setTimeout(fn, delay);
  };
}

const debouncedCalculate = debounce(calculateTotalPrice);

['input', 'change'].forEach(evt =>
  document.body.addEventListener(evt, e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') debouncedCalculate();
  })
);



//----------------------------------------------------BATHROOM C0DE-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Add New Cabinet Template
let cabinetCount = 1;

//RESET ACTIONS
function resetBathroomBreakdownValues() {
  const ids = [
    'bathroom-total',
    'bathroom-upgrade-total',
    'bathroom-custom-duties-total',
    'bathroom-grand-total'
  ];
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = '$0.00';
  });
}
function resetBathroomErrorMessage() {
  const errorBox = document.getElementById('bathroom-error-message');
  if (errorBox) {
    errorBox.textContent = "";
    errorBox.style.display = "none";
  }
}
function resetBathroomCountertop() {
  // Reset all countertop dropdowns
  const countertopFields = [
    'bath-countertop-material',
    'bath-countertop-pricelevel',
    'bath-countertop-depth',
    'bath-countertop-length',
    'bath-countertop-thickness',
    'bath-sink-type'
  ];

  countertopFields.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  // Reset sink number to default
  const sinkNum = document.getElementById("sink-number");
  if (sinkNum) sinkNum.value = "1";

  // Hide dynamic fields (price level + sink type)
  const priceLevelWrapper = document.getElementById("countertop-pricelevel-wrapper");
  const sinkTypeWrapper = document.getElementById("countertop-sinktype-wrapper");

  if (priceLevelWrapper) priceLevelWrapper.style.display = "none";
  if (sinkTypeWrapper) sinkTypeWrapper.style.display = "none";

  // Reset countertop totals in breakdown
  document.getElementById("bathroom-countertop-total").textContent = "$0.00";

  resetBathroomErrorMessage();

  // Recalculate full bathroom price
  calculateBathPrice();
}
function resetBathroomCabinets() {
  const container = document.getElementById("cabinet-container");
  container.innerHTML = "";

  cabinetCount = 0;
  addCabinet();

  // reset cabinet totals only
  document.getElementById("bathroom-total").textContent = "$0.00";
  document.getElementById("bathroom-accessories-total").textContent = "$0.00";
  document.getElementById("bathroom-custom-duties-total").textContent = "$0.00";
  
  calculateBathPrice();
}
function resetAllBathroomInputs() {
  ['bathroom-model', 'bathroom-finish'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  resetBathroomCabinets();
  resetBathroomCountertop();

  resetBathroomBreakdownValues();
  resetBathroomErrorMessage();
  
  //reset handle
  const handleSelect = document.getElementById("bath-handle-type");
  if (handleSelect) handleSelect.value = "";
  handleWrapper.style.display = "none";
  
  calculateBathPrice();
}

//CREATE NEW CABINET SECTION
function addCabinet() {
  cabinetCount++;

  const template = document.querySelector("#cabinet-template .cabinet-block");
  const clone = template.cloneNode(true);

  clone.querySelector(".cabinet-number").textContent = cabinetCount;

  clone.querySelector(".sink-unit").id = `sink${cabinetCount}-unit`;
  clone.querySelector(".bath-height").id = `bathroom${cabinetCount}-height`;
  clone.querySelector(".bath-length").id = `bathroom${cabinetCount}-length`;
  clone.querySelector(".bath-depth").id = `bathroom${cabinetCount}-depth`;

  clone.querySelectorAll("select").forEach(sel =>
    sel.addEventListener("change", calculateBathPrice)
  );

  document.getElementById("cabinet-container").appendChild(clone);
}

//dynamically creates a new cabinet section
document.addEventListener("DOMContentLoaded", () => {
  cabinetCount = 0;
  addCabinet(); //creates Cabinet 1
  /*document.getElementById("add-cabinet-btn").addEventListener("click", () => {
    cabinetCount++;

    const template = document.querySelector("#cabinet-template .cabinet-block");
    const clone = template.cloneNode(true);

    // Label the cabinet
    clone.querySelector(".cabinet-number").textContent = cabinetCount;

    // Assign unique IDs to each field
    clone.querySelector(".sink-unit").id = `sink${cabinetCount}-unit`;
    clone.querySelector(".bath-height").id = `bathroom${cabinetCount}-height`;
    clone.querySelector(".bath-length").id = `bathroom${cabinetCount}-length`;
    clone.querySelector(".bath-depth").id = `bathroom${cabinetCount}-depth`;

    // Add event listeners for recalculation
    clone.querySelectorAll("select").forEach(sel =>
      sel.addEventListener("change", calculateBathPrice)
    );

    document.getElementById("cabinet-container").appendChild(clone);*/

 //   calculateBathPrice(); //CHECK IF THIS SHOULD BE ADDED
  });

//When the user clicks add cabinet
document.getElementById("add-cabinet-btn").addEventListener("click", () => {
  addCabinet();
  calculateBathPrice();
});

//Update Price based on Dealer Level
document.getElementById("bathroom-dealer-type").addEventListener("change", calculateBathPrice);

// Price data for this calculator lives in data/bathroom.json and is loaded when the tab is opened.
let bathPricing, bathGresPricing, bathOcritechPricing, handlePricing, sinkTypePricing, puntotreDealerMultipliers;
PriceData.register('bathroom', d => {
  ({ bathPricing, bathGresPricing, bathOcritechPricing, handlePricing, sinkTypePricing, puntotreDealerMultipliers } = d);
});

//Dynamic Price Level Question based on Material
const materialSelect = document.getElementById("bath-countertop-material");
const priceLevelWrapper = document.getElementById("countertop-pricelevel-wrapper");
const priceLevelSelect = document.getElementById("bath-countertop-pricelevel");
materialSelect.addEventListener("change", () => {
  const value = materialSelect.value;
  // Show price level ONLY for ceramic materials
  if (value === "ceramic_hole" || value === "ceramic_sink") {
    priceLevelWrapper.style.display = "block";
  } else { // Hide and reset if switching to Ocritech
    priceLevelWrapper.style.display = "none";
    priceLevelSelect.value = "";
  }

  // Recalculate totals
  calculateBathPrice();
});


//Dynamic Sink Upgrade Question based on Material
const sinkTypeWrapper = document.getElementById("countertop-sinktype-wrapper");
const sinkTypeSelect = document.getElementById("bath-sink-type");
materialSelect.addEventListener("change", () => {
  const value = materialSelect.value;

  // Show only for ocritech integrated sink
  if (value === "ocritech_sink") {
    sinkTypeWrapper.style.display = "block";
  } else {
    sinkTypeWrapper.style.display = "none";
    sinkTypeSelect.value = ""; // reset selection
  }

  calculateBathPrice();
});

//Dynamic Handle Question based on Model
const modelSelect = document.getElementById("bathroom-model");
const handleWrapper = document.getElementById("bathroom-handle-wrapper");
const handleSelect = document.getElementById("bath-handle-type");
function updateHandleVisibility() {
  const model = modelSelect.value;
  if (model === "vertigo") {
    handleWrapper.style.display = "block";
  } else {
    handleWrapper.style.display = "none";
    handleSelect.value = ""; // reset when hidden
  }
  calculateBathPrice();
}

modelSelect.addEventListener("change", updateHandleVisibility);

function calculateVanityPrice(cabIndex) {
  let bathroomModelEntry = document.getElementById('bathroom-model').value;
  const bathroomFinishEntry = document.getElementById('bathroom-finish').value;
  const sinkUnitEntry = document.getElementById(`sink${cabIndex}-unit`).value;
  const bathroomHeightEntry = document.getElementById(`bathroom${cabIndex}-height`).value;
  const bathroomLengthEntry = document.getElementById(`bathroom${cabIndex}-length`).value;
  const bathroomDepthEntry = document.getElementById(`bathroom${cabIndex}-depth`).value;
  
  //Normalize model for pricing lookup 
  let normalizedBathModel = bathroomModelEntry;
  if (bathroomModelEntry === "vertigoEVO" || bathroomModelEntry === "reverso") {
    normalizedBathModel = "vertigo";
  }

    // Check if all required fields are selected
  const bathAllSelected = [bathroomModelEntry, bathroomFinishEntry, sinkUnitEntry, bathroomHeightEntry, bathroomLengthEntry, bathroomDepthEntry].every(val => val && val !== "");
  
  if (!bathAllSelected) return { price: 0, complete: false, match: true };
  
  // Find matching row  
  const bathMatch = bathPricing.find(
    row =>
    row.bathroomModel === normalizedBathModel && 
    row.sinkUnit === sinkUnitEntry &&
    row.bathroomHeight === bathroomHeightEntry && 
    row.bathroomLength === bathroomLengthEntry && 
    row.bathroomDepth === bathroomDepthEntry
  );
  
  if(!bathMatch) {
    return {price: 0, complete: true, match: false};
  }
  
  let bathPrice = bathMatch.bathroomFinishes[bathroomFinishEntry];
  
  if (bathroomModelEntry === "vertigoEVO") {
    bathPrice = Math.round(bathPrice * 1.053);
  }
  
  // Add handle pricing (global selection applies to all cabinets)
  const handleType = document.getElementById("bath-handle-type")?.value;
  if (handleType) {
    if (bathroomHeightEntry === "bheight24cm1dr" || bathroomHeightEntry === "bheight36cm1dr") { //1 handle required
      console.log("bathPrice pre handle: ", bathPrice);
      bathPrice += handlePricing[handleType] || 0;
      console.log("handle price: ", handlePricing[handleType]);
    } else if (bathroomHeightEntry === "bheight48cm2dr" || bathroomHeightEntry === "bheight60cm2dr") { //2 handles required
      console.log("bathPrice pre handle: ", bathPrice);
      bathPrice += handlePricing[handleType] * 2 || 0;
      console.log("handle price: ", handlePricing[handleType] * 2);
    }
  
}
  
  
  return {price: bathPrice, complete: true, match: true};
}

function calculateBathPrice() {
  if (!PriceData.ready('bathroom', calculateBathPrice)) return; // price data still loading; re-runs when it arrives
  const bathErrorBox = document.getElementById("bathroom-error-message");
  bathErrorBox.textContent = "";
  
  //calculates vanity price
  let vanityTotal = 0;
  let bathCountertopTotal = 0;
  let bathGrandTotal = 0;
  
  for (let i = 1; i <= cabinetCount; i++) {
    const result = calculateVanityPrice(i);
    //if vanity match not found
    if (result.complete && !result.match) {
      bathErrorBox.textContent =
        `The configuration of cabinet ${i} is not available. Please try another combination or contact Thelia Group.`;
      bathErrorBox.style.color = "red";
      document.getElementById("bathroom-total").textContent = "$0.00";
      document.getElementById("bathroom-grand-total").textContent = "$0.00";
      return;
    }
    vanityTotal += result.price;
  }
  
    
  //COUNTERTOP SECTION
  const counterMaterial = document.getElementById('bath-countertop-material')?.value;
  const counterThickness = document.getElementById('bath-countertop-thickness')?.value;
  const counterLength = document.getElementById('bath-countertop-length')?.value;
  const counterDepth = document.getElementById('bath-countertop-depth')?.value;
  const counterPriceLevel = document.getElementById("bath-countertop-pricelevel").value;
  
  const sinkNumber = document.getElementById("sink-number")?.value;
  
  const countertopFieldsSelected =
        counterMaterial &&
        counterThickness &&
        counterLength &&
        counterDepth &&
        (// Ceramic requires price level but not Ocritech
          (counterMaterial === "ceramic_hole" || counterMaterial === "ceramic_sink")
          ? counterPriceLevel
          : true // Ocritech does NOT require price level
        );

  if (countertopFieldsSelected) {
    let pricingArray;
    let priceExtractor;

    // Determine which pricing array to use
    if (counterMaterial === "ceramic_hole" || counterMaterial === "ceramic_sink") {
      pricingArray = bathGresPricing;
      // Ceramic uses price levels
      priceExtractor = (match) => match.bathCountertopPriceLevel[counterPriceLevel];
    } else if (counterMaterial === "ocritech_hole" || counterMaterial === "ocritech_sink") {
      pricingArray = bathOcritechPricing;
      // Ocritech uses a single price field
      priceExtractor = (match) => match.bathCountertopPrice;
    }

    const gresMatch = pricingArray.find(row =>
      row.bathCountertopMaterial === counterMaterial &&
      row.bathCountertopThickness == counterThickness &&
      row.bathCountertopDepth === counterDepth &&
      row.bathCountertopLength === counterLength
    );
    
    if (!gresMatch) {
    bathErrorBox.textContent =
      "This countertop selection is not available. Adjust your selection or contact Thelia Group for more options.";
    bathErrorBox.style.color = "red";
    // Reset countertop + grand total display
    document.getElementById("bathroom-countertop-total").textContent = "$0.00";
    document.getElementById("bathroom-grand-total").textContent = vanityTotal;
    return; // stop calculation cleanly
    }
    
    bathCountertopTotal += priceExtractor(gresMatch);

    //surcharge for 2 sinks
    if (sinkNumber === "2") {
      let surcharge = 0;
      if (counterMaterial === "ceramic_hole") {
        surcharge = 164;
      }
      if (counterMaterial === "ceramic_sink") {
        // Thickness-based surcharge
        if (counterThickness === "20+") {
          surcharge = 1802;
        } else {
          surcharge = 1268;
        }
      }
      if (counterMaterial === "ocritech_hole") {
        surcharge = 77;
      }
      if (counterMaterial === "ocritech_sink") {
        surcharge = 263;
      }

    bathCountertopTotal += surcharge;
  }
    
    // 🔹 BRACKET LOGIC (for thickness ≥ 4cm)
    if (counterThickness === "4+" || counterThickness === "20+") {
      // Determine number of brackets
      const numericLength = parseInt(counterLength.replace("bcounterlength", "").replace("cm", ""), 10);
      let bracketCount = numericLength <= 120 ? 2 : 3;
      // Determine price per bracket based on depth
      let bracketPrice = 0;
      if (counterDepth === "bcounterdepth40cm") {
        bracketPrice = 54;
      } else if (counterDepth === "bcounterdepth46cm" || counterDepth === "bcounterdepth51cm") {
        bracketPrice = 59;
      }
      const bracketTotal = bracketCount * bracketPrice;
      
      bathCountertopTotal += bracketTotal;
      console.log(`Bracket logic applied: ${bracketCount} brackets × ${bracketPrice} = ${bracketTotal}`);
    }
    
    // 🔹OCRITECH SINK TYPE UPGRADE SURCHARGE
    if (counterMaterial === "ocritech_sink") {
      const sinkType = document.getElementById("bath-sink-type")?.value;

      if (sinkType && sinkTypePricing[sinkType]) {
        bathCountertopTotal += sinkTypePricing[sinkType];
        console.log("Ocritech sink upgrade surcharge:", sinkTypePricing[sinkType]);
      }
    }
    
  }
  
  
  //CATALOG GRAND TOTAL PRICE
  bathGrandTotal = vanityTotal + bathCountertopTotal; 
  
  // Get dealer group multiplier
  const bathDealerGroup = document.getElementById("bathroom-dealer-type")?.value || "none";
  // Choose currency symbol
  const currencySymbol = bathDealerGroup === "none" ? "€" : "$";
  
  
  //CUSTOM DUTIES CALCULATIONS
  const bathCustomDuties = bathGrandTotal * 0.5 * 0.85 * 0.1 * dollarConversionRate;
  document.getElementById("bathroom-custom-duties-total").textContent =
    `$${bathCustomDuties.toLocaleString(undefined, { minimumFractionDigits: 2 })}`;
  
  //DEALER MULTIPLIER AND CONVERSION TO DOLLAR: 

  const bathDealerMultiplier = puntotreDealerMultipliers[bathDealerGroup] || 1;
  
  // Apply multiplier to cabinet + countertop totals
  const dealerVanityTotal = vanityTotal * bathDealerMultiplier;
  const dealerCountertopTotal = bathCountertopTotal * bathDealerMultiplier;
  
  document.getElementById("bathroom-total").textContent =
    `${currencySymbol}${dealerVanityTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  
  document.getElementById("bathroom-countertop-total").textContent =
    `${currencySymbol}${dealerCountertopTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
  
  const dealerBathGrandTotal = dealerVanityTotal + dealerCountertopTotal + bathCustomDuties;

  document.getElementById("bathroom-grand-total").textContent =
    `${currencySymbol}${dealerBathGrandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

document.querySelectorAll('#bathroom-model, #bathroom-finish, #sink-unit, #bath-height, #bath-length, #bath-depth, #bath-countertop, #bath-countertop-pricelevel, #bath-countertop-depth, #bath-countertop-length, #bath-countertop-thickness, #sink-number, #bath-sink-type, #bath-handle-type')
  .forEach(el => el.addEventListener('change', calculateBathPrice));



//----------------------------------------------------DOOR C0DE-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// Price data for this calculator lives in data/door.json and is loaded when the tab is opened.
let doorPricing, secretTwinSurcharge, doorFillingSurcharge, hingeSurcharge, doorHandlePrice, lockTypePrice, barausseDealerMultipliers;
PriceData.register('door', d => {
  ({ doorPricing, secretTwinSurcharge, doorFillingSurcharge, hingeSurcharge, doorHandlePrice, lockTypePrice, barausseDealerMultipliers } = d);
});





      
      
// Utility: reset totals and breakdown
function resetDoorBreakdownValues() {
  const ids = [
    'door-total',
    'door-upgrade-total',
    'door-handle-total',
    'door-custom-duties-total',
    'door-grand-total'
  ];
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = '$0.00';
  });
}

function resetErrorMessage() {
  const errorBox = document.getElementById('door-error-message');
  if (errorBox) {
    errorBox.textContent = "";
    errorBox.style.display = "none";
  }
}

// 🔹 Reset ALL inputs (except Sale Group)
function resetAllDoorInputs(calculatorId, totalId) {
  // Clear all door-related fields
  const fields = [
    'door-frame',
    'door-model',
    'door-finish',
    'door-height',
    'door-thickness',
    'door-hinge',
    'door-handle',
    'door-handle-finish',
    'door-lock'
  ];
  fields.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  // Refresh custom image-select dropdowns for finish and model
  refreshCustomSelect('door-finish');
  refreshCustomSelect('door-model');

  // Re-enable all options that may have been grayed out by filters
  ['door-frame', 'door-model', 'door-finish', 'door-height', 'door-thickness'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    Array.from(sel.options).forEach(opt => { opt.disabled = false; opt.hidden = false; opt.style.color = ''; });
  });

  // Reset toggle
  const fillingToggle = document.getElementById('filling');
  if (fillingToggle) fillingToggle.checked = true;

  // Reset totals and error
  resetDoorBreakdownValues();
  resetErrorMessage();
}

// 🔹 Reset Finish Levels only
function resetDoorFinishLevels(calculatorId, totalId) {
  const fields = ['door-frame', 'door-model', 'door-finish'];
  fields.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  resetDoorBreakdownValues();
  resetErrorMessage();
}

// 🔹 Reset Door Sizes only
function resetDoorSizes(calculatorId, totalId) {
  const fields = ['door-height', 'door-thickness'];
  fields.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = "";
  });

  // Reset toggle
  const fillingToggle = document.getElementById('filling');
  if (fillingToggle) fillingToggle.checked = true;

  resetDoorBreakdownValues();
  resetErrorMessage();
}

// door-width listener removed — width field no longer shown; hardcoded to "less-than-900mm"

// ================================================================
// Custom image-select dropdowns — door model & finish
// ================================================================

const leafModelBasePath = 'assets/';
const finishBasePath    = 'assets/';

const leafModelImages = {
  "ON":              "ON.png",
  "KIN":             "KIN.png",
  "KV":              "KV.png",
  "I1":              "I1.png",
  "I2":              "I2.png",
  "Q2":              "Q2.png",
  "Q3":              "Q3.png",
  "2Q2":             "2Q2.png",
  "PURA":            "PURA.png",
  "AURA":            "AURA.png",
  "QUADRO":          "QUADRO 1.png",
  "TRATTO":          "TRATTO4.png",
  "LUCIO":           "LUCIO10.png",
  "COLONIALE":       "COLONIALE21G.png",
  "EAN":             "EAN.png",
  "ONGA":            "ONGA.png",
  "DOGE PU":         "DOGE PU.png",
  "DOGE PP":         "DOGE PP.png",
  "DOGE PPP":        "DOGE PPP.png",
  "DOGE VU":         "DOGE VU.png",
  "DOGE VP":         "DOGE VP.png",
  "DOGE VPP":        "DOGE VPP.png",
  "RIALTO PU":       "RIALTO PU.png",
  "RIALTO PP":       "RIALTO PP.png",
  "RIALTO PPP":      "RIALTO PPP.png",
  "VENEZIA":         "VENEZIA 0G.png",
  "OPEN G":          "OPEN 21G.png",
  "ESPRIT PU":       "ESPRIT PU.png",
  "ESPRIT PP":       "ESPRIT PP.png",
  "ESPRIT PPP":      "ESPRIT PPP.png",
  "PALLADIO 121 PU": "PALLADIO 121 PU.png",
  "PALLADIO 122 PP": "PALLADIO 122 PP.png",
  "GIOTTO 02 PU":    "GIOTTO 02 PU.png",
  "GIOTTO 02 PP":    "GIOTTO 02 PP.png",
  "GIOTTO 02 VU":    "GIOTTO 02 VU.png",
  "GIOTTO 02 VP":    "GIOTTO 02 VP.png",
  "GIOTTO 11G":      "GIOTTO 11G.png",
  "GIOTTO 12G":      "GIOTTO 12G.png",
  "GIOTTO 13G":      "GIOTTO 13G.png",
  "RVU (TR)":        "RVU.png",
  "RVU G (TR)":      "RVU G (TR).png",
  "RLL":             "RLL.png",
  "OPEN 01 PU":      "OPEN 01 PU.png",
  "OPEN 01 PP":      "OPEN 01 PP.png",
  "OPEN 01 VU":      "OPEN 01 VU.png",
  "OPEN 01 VP":      "OPEN 01 VP.png",
  "OPEN 08 PU":      "OPEN 08 PU.png",
  "OPEN 08 PP":      "OPEN 08 PP.png",
  "OPEN 08 VP":      "OPEN 08 VP.png",
  "OPEN 15 PU":      "OPEN 15 PU.png",
  "OPEN 15 PP":      "OPEN 15 PP.png"
};

const finishImages = {
  "blanc":     "Blanc.png",
  "soft":     "Lacquer - Soft.png",
  "dark":     "Lacquer - Dark.png",
  "metal":     "Lacquer - Metal.png",
  "tortora":   "Lacquer - Tortora.png",
  "pearl":     "pearl.png",
  "glossy":    "Glossy.png",
  "nodato":    "nodato.png",
  "olmo":      "olmo.png",
  "sesamo":    "sesamo.png",
  "jazz":      "jazz.png",
  "blond":     "Blond.png",
  "carruba":   "carruba.png",
  "coloroc":   "coloroc.png",
  "masai":     "masai.png",
  "sigaro":    "sigaro.png",
  "cenere":    "cenere.png",
  "tabacco":   "tabacco.png",
  "vanilla":   "Vanilla.png",
  "canaletto": "canaletto.png",
  "moka":      "moka.png",
  "brina":     "brina.png",
  "ghiaccio":  "ghiaccio.png",
  "otter":     "otter.png",
  "walnut":    "walnut.png",
  "sabbia":    "sabbia.png",
  "you":       "you.png"
};

function buildCustomSelect(selectEl, imageMap, basePath) {
  if (selectEl.parentNode.classList.contains('custom-select-wrapper')) return;

  var placeholderOpt = Array.from(selectEl.options).find(function(o) { return !o.value; });
  var placeholderText = placeholderOpt ? placeholderOpt.text : 'Select...';

  var wrapper = document.createElement('div');
  wrapper.className = 'custom-select-wrapper';
  selectEl.parentNode.insertBefore(wrapper, selectEl);
  wrapper.appendChild(selectEl);
  selectEl.style.display = 'none';

  var trigger = document.createElement('div');
  trigger.className = 'custom-select-trigger';
  trigger.innerHTML = '<span class="custom-select-placeholder">' + placeholderText + '</span>'
                    + '<span class="custom-select-arrow">&#9660;</span>';
  wrapper.appendChild(trigger);

  var panel = document.createElement('div');
  panel.className = 'custom-select-options';
  wrapper.appendChild(panel);

  Array.from(selectEl.options).forEach(function(opt) {
    if (!opt.value) return;

    var div = document.createElement('div');
    div.className = 'custom-option';
    div.dataset.value = opt.value;
    if (opt.disabled) div.classList.add('disabled');

    var imgFile = imageMap[opt.value];
    if (imgFile) {
      var img = document.createElement('img');
      img.src = basePath + imgFile;
      img.alt = opt.text;
      img.loading = 'lazy';
      div.appendChild(img);
    } else {
      var ph = document.createElement('div');
      ph.className = 'custom-option-no-img';
      div.appendChild(ph);
    }

    var span = document.createElement('span');
    span.textContent = opt.text;
    div.appendChild(span);

    div.addEventListener('click', function(e) {
      if (div.classList.contains('disabled')) return;
      e.stopPropagation();
      selectEl.value = opt.value;
      panel.querySelectorAll('.custom-option').forEach(function(o) { o.classList.remove('selected'); });
      div.classList.add('selected');
      wrapper.classList.remove('open');
      updateCustomTrigger(wrapper, selectEl, imageMap, basePath);
      selectEl.dispatchEvent(new Event('change'));
    });

    panel.appendChild(div);
  });

  trigger.addEventListener('click', function(e) {
    e.stopPropagation();
    var isOpen = wrapper.classList.contains('open');
    closeAllCustomSelects();
    if (!isOpen) {
      wrapper.classList.add('open');
      var sel = panel.querySelector('.custom-option.selected');
      if (sel) sel.scrollIntoView({ block: 'nearest' });
    }
  });
}

function updateCustomTrigger(wrapper, selectEl, imageMap, basePath) {
  var trigger = wrapper.querySelector('.custom-select-trigger');
  var selectedOpt = (selectEl.selectedIndex >= 0) ? selectEl.options[selectEl.selectedIndex] : null;
  var placeholderOpt = Array.from(selectEl.options).find(function(o) { return !o.value; });
  var placeholderText = placeholderOpt ? placeholderOpt.text : 'Select...';

  if (!selectedOpt || !selectedOpt.value) {
    trigger.innerHTML = '<span class="custom-select-placeholder">' + placeholderText + '</span>'
                      + '<span class="custom-select-arrow">&#9660;</span>';
    return;
  }
  var imgFile = imageMap[selectedOpt.value];
  var imgHtml = imgFile
    ? '<img src="' + basePath + imgFile + '" alt="' + selectedOpt.text + '" class="trigger-img" loading="lazy">'
    : '<div class="custom-option-no-img trigger-no-img"></div>';
  trigger.innerHTML = imgHtml + '<span>' + selectedOpt.text + '</span>'
                    + '<span class="custom-select-arrow">&#9660;</span>';
}

function refreshCustomSelect(selectId) {
  var selectEl = document.getElementById(selectId);
  if (!selectEl) return;
  var wrapper = selectEl.closest('.custom-select-wrapper');
  if (!wrapper) return;
  var imageMap = (selectId === 'door-model') ? leafModelImages : finishImages;
  var basePath  = (selectId === 'door-model') ? leafModelBasePath : finishBasePath;
  var panel = wrapper.querySelector('.custom-select-options');
  if (!panel) return;

  // Sync disabled state from hidden <select> to visual options
  Array.from(panel.querySelectorAll('.custom-option')).forEach(function(div) {
    var matchOpt = Array.from(selectEl.options).find(function(o) { return o.value === div.dataset.value; });
    if (!matchOpt) return;
    if (matchOpt.disabled) { div.classList.add('disabled'); }
    else                   { div.classList.remove('disabled'); }
  });

  updateCustomTrigger(wrapper, selectEl, imageMap, basePath);
}

function closeAllCustomSelects() {
  document.querySelectorAll('.custom-select-wrapper.open').forEach(function(w) {
    w.classList.remove('open');
  });
}

function initCustomSelects() {
  var modelSel  = document.getElementById('door-model');
  var finishSel = document.getElementById('door-finish');
  if (modelSel)  buildCustomSelect(modelSel,  leafModelImages, leafModelBasePath);
  if (finishSel) buildCustomSelect(finishSel, finishImages,    finishBasePath);
}

// Close dropdowns when user clicks anywhere else
document.addEventListener('click', closeAllCustomSelects);

// Initialise after DOM is parsed
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCustomSelects);
} else {
  initCustomSelects();
}

// ---------------------------------------------------------------
// Door dropdown filtering helpers
// ---------------------------------------------------------------

// Step 1 — Finish selected: filter models that have this finish in any frame
function filterDoorModels() {
  if (!PriceData.ready('door', filterDoorModels)) return; // price data still loading; re-runs when it arrives
  const finish = document.getElementById('door-finish').value;
  if (!finish) return;

  const availableModels = new Set(
    doorPricing.filter(r => r.finishes[finish] !== undefined).map(r => r.model)
  );

  const modelSelect = document.getElementById('door-model');
  Array.from(modelSelect.options).forEach(opt => {
    if (!opt.value) return;
    if (availableModels.has(opt.value)) { opt.disabled = false; opt.style.color = ''; }
    else                                { opt.disabled = true;  opt.style.color = '#bbb'; }
  });
  if (modelSelect.value && !availableModels.has(modelSelect.value)) modelSelect.value = '';
  refreshCustomSelect('door-model');
}

// Step 2 — Model selected: filter frames available for this finish + model
function filterDoorFrames() {
  if (!PriceData.ready('door', filterDoorFrames)) return; // price data still loading; re-runs when it arrives
  const finish = document.getElementById('door-finish').value;
  const model  = document.getElementById('door-model').value;
  if (!finish || !model) return;

  const frameSelect = document.getElementById('door-frame');
  Array.from(frameSelect.options).forEach(opt => {
    if (!opt.value) return;
    let available = false;

    if (opt.value === 'wooden-frame') {
      available = doorPricing.some(r => r.model === model && r.frame === 'wooden-frame' && r.finishes[finish] !== undefined);
    } else if (opt.value === 'secret-frame') {
      available = doorPricing.some(r => r.model === model && r.frame === 'secret-frame' && r.finishes[finish] !== undefined);
    } else if (opt.value === 'secret-twin-frame') {
      available = doorPricing.some(r => r.model === model && r.frame === 'secret-frame' && r.finishes[finish] !== undefined);
    } else if (opt.value === 'ng-frame') {
      if (finish === 'you' || finish === 'glossy') {
        available = false;
      } else {
        available = doorPricing.some(r => r.model === model && r.frame === 'ng-frame'     && r.finishes[finish] !== undefined)
                 || doorPricing.some(r => r.model === model && r.frame === 'wooden-frame' && r.finishes[finish] !== undefined);
      }
    }

    if (available) { opt.disabled = false; opt.style.color = ''; }
    else           { opt.disabled = true;  opt.style.color = '#bbb'; }
  });

  if (frameSelect.value && frameSelect.options[frameSelect.selectedIndex]?.disabled) {
    frameSelect.value = '';
  }
}

// Step 3a — Frame selected: update thickness options (auto-set 60mm for secret frames, filter by data)
function updateDoorThicknessOptions() {
  if (!PriceData.ready('door', updateDoorThicknessOptions)) return; // price data still loading; re-runs when it arrives
  const finish    = document.getElementById('door-finish').value;
  const model     = document.getElementById('door-model').value;
  const frame     = document.getElementById('door-frame').value;
  const thicknessSelect = document.getElementById('door-thickness');

  // Secret / Secret Twin: only 60mm available — auto-select it
  if (frame === "secret-frame" || frame === "secret-twin-frame") {
    Array.from(thicknessSelect.options).forEach(opt => {
      if (opt.value === '45mm') { opt.disabled = true;  opt.style.color = '#bbb'; }
      else if (opt.value)       { opt.disabled = false; opt.style.color = ''; }
    });
    thicknessSelect.value = '60mm';
    return;
  }

  // Re-enable all options first
  Array.from(thicknessSelect.options).forEach(opt => { opt.disabled = false; opt.style.color = ''; });

  if (!finish || !model || !frame) return;

  // Filter by what's actually in doorPricing for this finish+model+frame
  const lookupFrame = frame === 'secret-twin-frame' ? 'secret-frame' : frame;
  let rows;
  if (frame === 'ng-frame') {
    const ngRows   = doorPricing.filter(r => r.model === model && r.frame === 'ng-frame'     && r.finishes[finish] !== undefined);
    const woodRows = doorPricing.filter(r => r.model === model && r.frame === 'wooden-frame' && r.finishes[finish] !== undefined);
    rows = [...ngRows, ...woodRows];
  } else {
    rows = doorPricing.filter(r => r.model === model && r.frame === lookupFrame && r.finishes[finish] !== undefined);
  }

  const availableThicknesses = new Set(rows.map(r => r.thickness));
  Array.from(thicknessSelect.options).forEach(opt => {
    if (!opt.value) return;
    if (availableThicknesses.has(opt.value)) { opt.disabled = false; opt.style.color = ''; }
    else                                     { opt.disabled = true;  opt.style.color = '#bbb'; }
  });
  if (thicknessSelect.value && !availableThicknesses.has(thicknessSelect.value)) thicknessSelect.value = '';
}

// Step 3b — Frame/Thickness selected: filter available heights and widths
const SMALL_DOOR_MODELS = new Set(['KIN', 'KV', 'I1', 'I2', 'Q2', 'Q3', '2Q2']);

function filterDoorSizes() {
  if (!PriceData.ready('door', filterDoorSizes)) return; // price data still loading; re-runs when it arrives
  const finish    = document.getElementById('door-finish').value;
  const model     = document.getElementById('door-model').value;
  const frame     = document.getElementById('door-frame').value;
  const thickness = document.getElementById('door-thickness').value;
  const heightSelect = document.getElementById('door-height');

  if (!finish || !model || !frame) return;

  // Width is always "less-than-900mm" (field removed from form)
  const lookupFrame = frame === 'secret-twin-frame' ? 'secret-frame' : frame;
  let rows;
  if (frame === 'ng-frame') {
    const ngRows   = doorPricing.filter(r => r.model === model && r.frame === 'ng-frame'     && r.finishes[finish] !== undefined && r.width === 'less-than-900mm');
    const woodRows = doorPricing.filter(r => r.model === model && r.frame === 'wooden-frame' && r.finishes[finish] !== undefined && r.width === 'less-than-900mm');
    rows = [...ngRows, ...woodRows];
  } else {
    rows = doorPricing.filter(r => r.model === model && r.frame === lookupFrame && r.finishes[finish] !== undefined && r.width === 'less-than-900mm');
  }
  if (thickness) rows = rows.filter(r => r.thickness === thickness);

  const availableHeights = new Set(rows.map(r => r.height));

  // KIN, KV, I1, I2, Q2, Q3, 2Q2: max 3000mm
  if (SMALL_DOOR_MODELS.has(model)) {
    availableHeights.delete('3010-to-3200-height');
    availableHeights.delete('3210-to-4000-height');
  }

  Array.from(heightSelect.options).forEach(opt => {
    if (!opt.value) return;
    // Show only the heights the price list has for this frame/model/finish
    const ok = availableHeights.has(opt.value);
    opt.disabled = !ok; opt.hidden = !ok; opt.style.color = '';
  });
  if (heightSelect.value && !availableHeights.has(heightSelect.value)) heightSelect.value = '';
}

// Helper: re-enable and clear all size selects (height, width, thickness)
function resetDoorSizeOptions() {
  ['door-thickness', 'door-height'].forEach(id => {
    const sel = document.getElementById(id);
    if (!sel) return;
    Array.from(sel.options).forEach(opt => { opt.disabled = false; opt.hidden = false; opt.style.color = ''; });
    sel.value = '';
  });
}

// ── Event listeners — cascade: finish → model → frame → thickness → height ──
// Rule: only clear a downstream value if it is no longer valid after the change.
// Each filter function already handles this — it only clears .value when the
// current selection is absent from the newly-computed available set.

document.getElementById('door-finish').addEventListener('change', function() {
  resetDoorBreakdownValues();
  // Re-enable all model/frame options so the filter functions can re-evaluate them
  ['door-model', 'door-frame'].forEach(id => {
    Array.from(document.getElementById(id).options)
      .forEach(opt => { opt.disabled = false; opt.style.color = ''; });
  });
  filterDoorModels();          // keeps model if still valid; clears only if not
  filterDoorFrames();          // keeps frame if still valid for finish+model
  updateDoorThicknessOptions(); // keeps/updates thickness
  filterDoorSizes();           // keeps height if still valid
});

document.getElementById('door-model').addEventListener('change', function() {
  resetDoorBreakdownValues();
  // Re-enable all frame options so the filter can re-evaluate them
  Array.from(document.getElementById('door-frame').options)
    .forEach(opt => { opt.disabled = false; opt.style.color = ''; });
  filterDoorFrames();          // keeps frame if still valid for finish+new model
  updateDoorThicknessOptions(); // keeps/updates thickness
  filterDoorSizes();           // keeps height if still valid
});

document.getElementById('door-frame').addEventListener('change', function() {
  resetDoorBreakdownValues();
  updateDoorThicknessOptions(); // auto-60mm for secret frames; otherwise keeps valid thickness
  filterDoorSizes();           // keeps height if still valid for new frame
});

document.getElementById('door-thickness').addEventListener('change', function() {
  resetDoorBreakdownValues();
  filterDoorSizes();           // keeps height if still valid for new thickness
});

// ---------------------------------------------------------------

function calculateDoorPrice() {
  if (!PriceData.ready('door', calculateDoorPrice)) return; // price data still loading; re-runs when it arrives
  const frame = document.getElementById('door-frame').value;
  const thickness = document.getElementById('door-thickness').value;
  const height = document.getElementById('door-height').value;
  const width = "less-than-900mm"; // width field removed; calculator covers ≤3ft doors only
  const finish = document.getElementById('door-finish').value; 
  const dealerType = document.getElementById('door-dealer-type').value;
  const model = document.getElementById('door-model').value;
  const fillingChecked = document.getElementById('filling').checked;
  const hinge = document.getElementById('door-hinge').value;
  const selectedHandle = document.getElementById('door-handle').value;
  const selectedFinish = document.getElementById('door-handle-finish').value;
  const selectedLockType = document.getElementById('door-lock').value;

 
  // Check if all required fields are selected
  const allSelected = [frame, thickness, height, finish, model].every(val => val && val !== "");

  const errorBox = document.getElementById('door-error-message');

  // NG frame: block glossy and "you" finishes
  if (frame === "ng-frame" && (finish === "you" || finish === "glossy")) {
    if (allSelected) {
      errorBox.textContent = "This finish is not available for the NG frame.";
      errorBox.style.display = "block";
      errorBox.style.color = "red";
      resetDoorBreakdownValues();
    }
    return;
  }

  const effectiveFrame = frame === "secret-twin-frame" ? "secret-frame" : frame;

  // Find matching row — for ng-frame, try ng-frame entries first, then fall back to wooden-frame
  let match = doorPricing.find(
    row =>
      row.model === model &&
      row.frame === effectiveFrame &&
      row.thickness === thickness &&
      row.width === width &&
      row.height === height
  );

  // NG frame fallback: if no ng-frame entry exists, OR the entry doesn't have this finish
  // (laminates use NG-specific prices; lacquers/veneers fall back to wooden-frame prices)
  if (frame === "ng-frame" && (!match || !match.finishes[finish])) {
    const woodenMatch = doorPricing.find(
      row =>
        row.model === model &&
        row.frame === "wooden-frame" &&
        row.thickness === thickness &&
        row.width === width &&
        row.height === height
    );
    if (woodenMatch) match = woodenMatch;
  }

  if (!match) {
    if (allSelected) {
      errorBox.textContent =
        "This configuration is not available. Please contact Thelia Group for assistance.";
      errorBox.style.display = "block";
      resetDoorBreakdownValues();
    } else {
      errorBox.textContent = "";
    }
    return;
  }

  let basePrice = match.finishes[finish];  

  if (!basePrice) {
    const errorBox = document.getElementById('door-error-message');
    if (allSelected) {
      errorBox.textContent =
      "This finish is not available for the selected configuration.";
      errorBox.style.display = "block";
      errorBox.style.color = "red";
      resetDoorBreakdownValues();
    } else {
      resetErrorMessage();
    }
    return;
  } else {
    resetErrorMessage()
  }
    
  //Handle Pricing - standard vs. privacy
  let handlePrice = 0;
  
  if(selectedLockType) {
    const handleMatch = doorHandlePrice.find(
    item =>
    item.dhandle === selectedHandle &&
    item.dhandlefinish === selectedFinish 
    );
    if (handleMatch) {
      const usePrivacyPrice = selectedLockType === "privacy-lock" || selectedLockType === "yalelock";
      handlePrice = usePrivacyPrice
        ? handleMatch.lock.privacy
      : handleMatch.lock.standard;
    }
  }
  
  //lock-type add on price
  let lockAddonPrice = 0;
  const lockMatch = lockTypePrice.find(
    item => item.doorLock === selectedLockType
  );
  if (lockMatch) {
    lockAddonPrice = lockMatch.doorHandleFinish[selectedFinish] ?? 0;
  }
  
   
  // Apply dealer discount - THIS IS DISCOUNT ON THE EURO - WILL NEED TO BE CHANGED IF CONVERSION IS CHANGED.
 
  // 🔹 Secret-twin frame surcharge
  if (frame === "secret-twin-frame") {
    basePrice += secretTwinSurcharge[height] ?? 0;
  }
  
  let doorGrandTotal = basePrice;
  
  // 🔹 Solid filling surcharge if toggle is on
  let fillingSurcharge = 0;
  if (fillingChecked) {
    fillingSurcharge = doorFillingSurcharge[thickness]?.[height] ?? 0;
  }
  
  //Add Hinge Upgrade Cost
  let hingeUpgrade = 0; 
  hingeUpgrade = hingeSurcharge[hinge]; 
  
  //Calculate Total Upgrade Cost
  const upgradeTotal = fillingSurcharge + hingeUpgrade + lockAddonPrice;
  doorGrandTotal += upgradeTotal;
  doorGrandTotal += handlePrice; // include handle so Total = Door + Upgrades + Handle + Duties

  //Consider dealer discount
  let doorCustomDuties = doorGrandTotal * 0.5 * 0.9 * 0.75 * 0.15 * dollarConversionRate; // duties in dollars
  // For Catalog Price (none) everything is in euros — add the euro-equivalent of duties
  const dutiesForTotal = dealerType === "none" ? doorCustomDuties / dollarConversionRate : doorCustomDuties;
  let discountedDoorGrandTotal = (doorGrandTotal * (barausseDealerMultipliers[dealerType] ?? 1)) + dutiesForTotal;
  let discountedBasePrice = basePrice * (barausseDealerMultipliers[dealerType] ?? 1);
  let discountedUpgradeSurcharge = upgradeTotal * (barausseDealerMultipliers[dealerType] ?? 1);
  let discountedHandlePrice = handlePrice * (barausseDealerMultipliers[dealerType] ?? 1);

  const doorDealerGroup = document.getElementById("door-dealer-type")?.value || "none";
  const doorCurrencySymbol = doorDealerGroup === "none" ? "€" : "$";
  
  // Update UI
   document.getElementById('door-grand-total').textContent =
    `${doorCurrencySymbol}${discountedDoorGrandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('door-total').textContent =
    `${doorCurrencySymbol}${discountedBasePrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('door-upgrade-total').textContent =
    `${doorCurrencySymbol}${discountedUpgradeSurcharge.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  // Sub-breakdown items (apply same dealer multiplier)
  const fmt = v => `${doorCurrencySymbol}${(v * (barausseDealerMultipliers[dealerType] ?? 1)).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  document.getElementById('door-hinge-sub').textContent    = fmt(hingeUpgrade);
  document.getElementById('door-filling-sub').textContent  = fmt(fillingSurcharge);
  document.getElementById('door-lock-sub').textContent     = fmt(lockAddonPrice);
  document.getElementById('door-handle-total').textContent =
    `${doorCurrencySymbol}${discountedHandlePrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  // For Catalog Price show duties in euros; all other sale groups show in dollars
  const dutiesSymbol = dealerType === "none" ? "€" : "$";
  const dutiesAmount = dealerType === "none" ? doorCustomDuties / dollarConversionRate : doorCustomDuties;
  document.getElementById('door-custom-duties-total').textContent =
    `${dutiesSymbol}${dutiesAmount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

}


document.querySelectorAll('#door-frame, #door-thickness, #door-height, #door-finish, #door-dealer-type, #door-model, #filling, #door-hinge, #door-handle, #door-handle-finish, #privacy-lock, #door-lock')
  .forEach(el => el.addEventListener('change', calculateDoorPrice));

function toggleUpgradeBreakdown() {
  var panel = document.getElementById('door-upgrade-breakdown');
  var arrow = document.getElementById('upgrade-arrow');
  if (!panel) return;
  var isOpen = panel.style.display === 'block';
  panel.style.display = isOpen ? 'none' : 'block';
  if (arrow) arrow.innerHTML = isOpen ? '&#9656;' : '&#9662;';
}





//----------------------------------------------------FLOOR C0DE-----------------------------------------------------------------------------------------------------------------------------------------------------------------------------

//Update Finish Dropdown based on Patina Answer
document.getElementById('floor-wood-grade').addEventListener('change', function () {
  const selectedGrade = this.value.toLowerCase();
  const standardFinish = document.getElementById('standard-finish-wrapper');
  const patinaFinish = document.getElementById('patina-finish-wrapper');

  if (['prima', 'select', 'natura'].includes(selectedGrade)) {
    standardFinish.style.display = 'block';
    patinaFinish.style.display = 'none';
  } else if (selectedGrade === 'patina') {
    standardFinish.style.display = 'none';
    patinaFinish.style.display = 'block';
  } else {
    // Reset both if nothing valid is selected
    standardFinish.style.display = 'none';
    patinaFinish.style.display = 'none';
  }
});


// Price data for this calculator lives in data/floor.json and is loaded when the tab is opened.
let floorPricing, customBrushPrice, sawCutPrice, crossedSawCutPrice, agedEffectPrice, handmadePlaningPrice, dealerMultiplierLagunaSuperfici;
PriceData.register('floor', d => {
  ({ floorPricing, customBrushPrice, sawCutPrice, crossedSawCutPrice, agedEffectPrice, handmadePlaningPrice, dealerMultiplierLagunaSuperfici } = d);
});


//FLOOR-SPECIFIC ERROR LOGIC
function showFloorError(message) {
  const warning = document.getElementById('floor-error-message');
  if (warning) {
    warning.textContent = message;
    warning.style.display = 'block';
  }
}

function clearFloorError() {
  const warning = document.getElementById('floor-error-message');
  if (warning) {
    warning.textContent = '';
    warning.style.display = 'none';
  }
}


let lastInvalidCombo = null;
let floorWarningTimer = null;

function calculateFloorPrice() {
  if (!PriceData.ready('floor', calculateFloorPrice)) return; // price data still loading; re-runs when it arrives
  clearFloorError();

  const floorWoodGrade = document.getElementById('floor-wood-grade').value.toLowerCase();
  const floorWidth = document.getElementById('floor-board-width').value;
  const floorSqFt = parseFloat(document.getElementById('floor-sqft').value);

  // ✅ Determine finish based on wood grade
  const floorFinish = floorWoodGrade === 'patina'
    ? document.getElementById('patina-floor-finish').value
    : document.getElementById('standard-floor-finish').value;

  const requiredFields = [floorWoodGrade, floorFinish, floorWidth];
  const allSelected = requiredFields.every(val => val && val !== '');
  
  if (allSelected) {
    const hasPricing =
    floorPricing[floorWidth] &&
    floorPricing[floorWidth][floorWoodGrade] &&
    floorPricing[floorWidth][floorWoodGrade][floorFinish] !== undefined;
    
    if (!hasPricing) {
      resetFloorBreakdownValues();
      showFloorError("Pricing is not available for the selected combination. Please revise your input.");
      return;
    } else{ 
      clearFloorError();
    }
  } else {
    clearFloorError();
    resetFloorBreakdownValues();
    return;
  }
  
  const comboKey = `${floorWidth}|${floorWoodGrade}|${floorFinish}`;
  
  // ✅ Valid combo
  const unitPrice = floorPricing[floorWidth][floorWoodGrade][floorFinish];
  let floorOnlyPrice = unitPrice * (isNaN(floorSqFt) ? 0 : floorSqFt);
  
  // ✅ Check if custom brush is selected
  const includeCustomBrush = document.getElementById('floor-custom-brush').checked;
  const includeSawCut = document.getElementById('floor-saw-cut').checked;
  const includeCrossedSawCut = document.getElementById('floor-crossed-saw-cut').checked;
  const includeAgedEffect = document.getElementById('floor-aged-effect').checked;
  const includeHandmadePlaning = document.getElementById('floor-handmade-planing').checked;

  const extraFloorInput = document.getElementById('floor-extra-sqft').value;
  const extraFloorPercent = isNaN(parseFloat(extraFloorInput)) ? 0 : parseFloat(extraFloorInput) / 100;

  
  let floorCustomizationTotal = 0;
  if (includeCustomBrush) {
    floorCustomizationTotal = floorSqFt * customBrushPrice;
  }
  if (includeSawCut) {
    floorCustomizationTotal += floorSqFt * sawCutPrice;
  }
    if (includeCrossedSawCut) {
    floorCustomizationTotal += floorSqFt * crossedSawCutPrice;
  }
    if (includeAgedEffect) {
    floorCustomizationTotal += floorSqFt * agedEffectPrice;
  }
    if (includeHandmadePlaning) {
    floorCustomizationTotal += floorSqFt * handmadePlaningPrice;
  }
  //Add 15% buffer to sqft for cuts
  const additionalBuffer = (floorCustomizationTotal + floorOnlyPrice) * extraFloorPercent;
  const floorTotalWithBuffer = floorOnlyPrice + floorCustomizationTotal + additionalBuffer; //add 15% buffer of material
  //Add 10% custom duties
  const floorCustomDuties = floorTotalWithBuffer * 0.5 * 0.1;
  document.getElementById('floor-custom-duties-total').textContent = `$${floorCustomDuties.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  
  function applyDealerAdjustmentFloor(value, dealerType){
    const multiplier = dealerMultiplierLagunaSuperfici[dealerType] ?? 1;
    return value * multiplier;
  }
  const dealerType = document.getElementById('floor-dealer-type').value;
  
  const dealerFloorOnlyPrice = applyDealerAdjustmentFloor(floorOnlyPrice, dealerType);
  document.getElementById('floor-total').textContent = `$${dealerFloorOnlyPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  
  const dealerFloorCustomizationTotal = applyDealerAdjustmentFloor(floorCustomizationTotal, dealerType);
  document.getElementById('floor-custom-total').textContent = `$${dealerFloorCustomizationTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const dealerAdditionalBuffer = applyDealerAdjustmentFloor(additionalBuffer, dealerType);
  document.getElementById('floor-additional-buffer-total').textContent = `$${dealerAdditionalBuffer.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    
  const floorGrandTotal = dealerFloorOnlyPrice + dealerFloorCustomizationTotal + dealerAdditionalBuffer + floorCustomDuties;
  document.getElementById('floor-grand-total').textContent = `$${floorGrandTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

}



// ✅ Bind all inputs and selects inside #floor-calculator
document.querySelectorAll('#floor-calculator select, #floor-calculator input').forEach(el => {
  el.addEventListener('change', calculateFloorPrice);
});

// ✅ Bind dealer-type separately (outside #floor-calculator)
document.getElementById('floor-dealer-type').addEventListener('change', calculateFloorPrice);

//resets all values to 0 - used after error is triggered
function resetFloorBreakdownValues() {
  const ids = [
    'floor-total',
    'floor-custom-total',
    'floor-additional-buffer-total',
    'floor-custom-duties-total',
    'floor-grand-total'
  ];
  ids.forEach(id => {
    const el = document.getElementById(id);
    if (el) el.textContent = '$0.00';
  });
}

// The Discount Calculator is the tab shown when the page opens, so fetch its price list right away.
PriceData.load('discount').catch(() => {});
