(() => {
  "use strict";

  const VERSION = "1.8.1";
  const MINIMUM_AGE = 18;
  const COUNTRY_OPTIONS = Object.freeze([
    ["US", "United States"],
    ["AF", "Afghanistan"],
    ["AX", "Åland Islands"],
    ["AL", "Albania"],
    ["DZ", "Algeria"],
    ["AS", "American Samoa"],
    ["AD", "Andorra"],
    ["AO", "Angola"],
    ["AI", "Anguilla"],
    ["AQ", "Antarctica"],
    ["AG", "Antigua & Barbuda"],
    ["AR", "Argentina"],
    ["AM", "Armenia"],
    ["AW", "Aruba"],
    ["AU", "Australia"],
    ["AT", "Austria"],
    ["AZ", "Azerbaijan"],
    ["BS", "Bahamas"],
    ["BH", "Bahrain"],
    ["BD", "Bangladesh"],
    ["BB", "Barbados"],
    ["BY", "Belarus"],
    ["BE", "Belgium"],
    ["BZ", "Belize"],
    ["BJ", "Benin"],
    ["BM", "Bermuda"],
    ["BT", "Bhutan"],
    ["BO", "Bolivia"],
    ["BA", "Bosnia & Herzegovina"],
    ["BW", "Botswana"],
    ["BV", "Bouvet Island"],
    ["BR", "Brazil"],
    ["IO", "British Indian Ocean Territory"],
    ["VG", "British Virgin Islands"],
    ["BN", "Brunei"],
    ["BG", "Bulgaria"],
    ["BF", "Burkina Faso"],
    ["BI", "Burundi"],
    ["KH", "Cambodia"],
    ["CM", "Cameroon"],
    ["CA", "Canada"],
    ["CV", "Cape Verde"],
    ["BQ", "Caribbean Netherlands"],
    ["KY", "Cayman Islands"],
    ["CF", "Central African Republic"],
    ["TD", "Chad"],
    ["CL", "Chile"],
    ["CN", "China"],
    ["CX", "Christmas Island"],
    ["CC", "Cocos (Keeling) Islands"],
    ["CO", "Colombia"],
    ["KM", "Comoros"],
    ["CG", "Congo - Brazzaville"],
    ["CD", "Congo - Kinshasa"],
    ["CK", "Cook Islands"],
    ["CR", "Costa Rica"],
    ["CI", "Côte d’Ivoire"],
    ["HR", "Croatia"],
    ["CU", "Cuba"],
    ["CW", "Curaçao"],
    ["CY", "Cyprus"],
    ["CZ", "Czechia"],
    ["DK", "Denmark"],
    ["DJ", "Djibouti"],
    ["DM", "Dominica"],
    ["DO", "Dominican Republic"],
    ["EC", "Ecuador"],
    ["EG", "Egypt"],
    ["SV", "El Salvador"],
    ["GQ", "Equatorial Guinea"],
    ["ER", "Eritrea"],
    ["EE", "Estonia"],
    ["SZ", "Eswatini"],
    ["ET", "Ethiopia"],
    ["FK", "Falkland Islands (Islas Malvinas)"],
    ["FO", "Faroe Islands"],
    ["FJ", "Fiji"],
    ["FI", "Finland"],
    ["FR", "France"],
    ["GF", "French Guiana"],
    ["PF", "French Polynesia"],
    ["TF", "French Southern Territories"],
    ["GA", "Gabon"],
    ["GM", "Gambia"],
    ["GE", "Georgia"],
    ["DE", "Germany"],
    ["GH", "Ghana"],
    ["GI", "Gibraltar"],
    ["GR", "Greece"],
    ["GL", "Greenland"],
    ["GD", "Grenada"],
    ["GP", "Guadeloupe"],
    ["GU", "Guam"],
    ["GT", "Guatemala"],
    ["GG", "Guernsey"],
    ["GN", "Guinea"],
    ["GW", "Guinea-Bissau"],
    ["GY", "Guyana"],
    ["HT", "Haiti"],
    ["HM", "Heard & McDonald Islands"],
    ["HN", "Honduras"],
    ["HK", "Hong Kong"],
    ["HU", "Hungary"],
    ["IS", "Iceland"],
    ["IN", "India"],
    ["ID", "Indonesia"],
    ["IR", "Iran"],
    ["IQ", "Iraq"],
    ["IE", "Ireland"],
    ["IM", "Isle of Man"],
    ["IL", "Israel"],
    ["IT", "Italy"],
    ["JM", "Jamaica"],
    ["JP", "Japan"],
    ["JE", "Jersey"],
    ["JO", "Jordan"],
    ["KZ", "Kazakhstan"],
    ["KE", "Kenya"],
    ["KI", "Kiribati"],
    ["KW", "Kuwait"],
    ["KG", "Kyrgyzstan"],
    ["LA", "Laos"],
    ["LV", "Latvia"],
    ["LB", "Lebanon"],
    ["LS", "Lesotho"],
    ["LR", "Liberia"],
    ["LY", "Libya"],
    ["LI", "Liechtenstein"],
    ["LT", "Lithuania"],
    ["LU", "Luxembourg"],
    ["MO", "Macao"],
    ["MG", "Madagascar"],
    ["MW", "Malawi"],
    ["MY", "Malaysia"],
    ["MV", "Maldives"],
    ["ML", "Mali"],
    ["MT", "Malta"],
    ["MH", "Marshall Islands"],
    ["MQ", "Martinique"],
    ["MR", "Mauritania"],
    ["MU", "Mauritius"],
    ["YT", "Mayotte"],
    ["MX", "Mexico"],
    ["FM", "Micronesia"],
    ["MD", "Moldova"],
    ["MC", "Monaco"],
    ["MN", "Mongolia"],
    ["ME", "Montenegro"],
    ["MS", "Montserrat"],
    ["MA", "Morocco"],
    ["MZ", "Mozambique"],
    ["MM", "Myanmar (Burma)"],
    ["NA", "Namibia"],
    ["NR", "Nauru"],
    ["NP", "Nepal"],
    ["NL", "Netherlands"],
    ["NC", "New Caledonia"],
    ["NZ", "New Zealand"],
    ["NI", "Nicaragua"],
    ["NE", "Niger"],
    ["NG", "Nigeria"],
    ["NU", "Niue"],
    ["NF", "Norfolk Island"],
    ["KP", "North Korea"],
    ["MK", "North Macedonia"],
    ["MP", "Northern Mariana Islands"],
    ["NO", "Norway"],
    ["OM", "Oman"],
    ["PK", "Pakistan"],
    ["PW", "Palau"],
    ["PS", "Palestine"],
    ["PA", "Panama"],
    ["PG", "Papua New Guinea"],
    ["PY", "Paraguay"],
    ["PE", "Peru"],
    ["PH", "Philippines"],
    ["PN", "Pitcairn Islands"],
    ["PL", "Poland"],
    ["PT", "Portugal"],
    ["PR", "Puerto Rico"],
    ["QA", "Qatar"],
    ["RE", "Réunion"],
    ["RO", "Romania"],
    ["RU", "Russia"],
    ["RW", "Rwanda"],
    ["WS", "Samoa"],
    ["SM", "San Marino"],
    ["ST", "São Tomé & Príncipe"],
    ["SA", "Saudi Arabia"],
    ["SN", "Senegal"],
    ["RS", "Serbia"],
    ["SC", "Seychelles"],
    ["SL", "Sierra Leone"],
    ["SG", "Singapore"],
    ["SX", "Sint Maarten"],
    ["SK", "Slovakia"],
    ["SI", "Slovenia"],
    ["SB", "Solomon Islands"],
    ["SO", "Somalia"],
    ["ZA", "South Africa"],
    ["GS", "South Georgia & South Sandwich Islands"],
    ["KR", "South Korea"],
    ["SS", "South Sudan"],
    ["ES", "Spain"],
    ["LK", "Sri Lanka"],
    ["BL", "St. Barthélemy"],
    ["SH", "St. Helena"],
    ["KN", "St. Kitts & Nevis"],
    ["LC", "St. Lucia"],
    ["MF", "St. Martin"],
    ["PM", "St. Pierre & Miquelon"],
    ["VC", "St. Vincent & Grenadines"],
    ["SD", "Sudan"],
    ["SR", "Suriname"],
    ["SJ", "Svalbard & Jan Mayen"],
    ["SE", "Sweden"],
    ["CH", "Switzerland"],
    ["SY", "Syria"],
    ["TW", "Taiwan"],
    ["TJ", "Tajikistan"],
    ["TZ", "Tanzania"],
    ["TH", "Thailand"],
    ["TL", "Timor-Leste"],
    ["TG", "Togo"],
    ["TK", "Tokelau"],
    ["TO", "Tonga"],
    ["TT", "Trinidad & Tobago"],
    ["TN", "Tunisia"],
    ["TR", "Türkiye"],
    ["TM", "Turkmenistan"],
    ["TC", "Turks & Caicos Islands"],
    ["TV", "Tuvalu"],
    ["UM", "U.S. Outlying Islands"],
    ["VI", "U.S. Virgin Islands"],
    ["UG", "Uganda"],
    ["UA", "Ukraine"],
    ["AE", "United Arab Emirates"],
    ["GB", "United Kingdom"],
    ["UY", "Uruguay"],
    ["UZ", "Uzbekistan"],
    ["VU", "Vanuatu"],
    ["VA", "Vatican City"],
    ["VE", "Venezuela"],
    ["VN", "Vietnam"],
    ["WF", "Wallis & Futuna"],
    ["EH", "Western Sahara"],
    ["YE", "Yemen"],
    ["ZM", "Zambia"],
    ["ZW", "Zimbabwe"]
  ]);
  const COUNTRY_CODE_SET = new Set(COUNTRY_OPTIONS.map(([code]) => code));
  const PENDING_KEY = "herdharbor_pending_registration_v181";
  const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const MAX_BOOT_ATTEMPTS = 80;
  const BOOT_INTERVAL_MS = 250;
  let bootTimer = null;
  let statusInFlight = null;
  let registrationGeneration = 0;
  const registrationUser = () => window.HerdHarborCloud?.getSession?.()?.user || null;
  const registrationEmail = value => String(value || '').trim().toLowerCase();
  let lastCheckedUserId = "";

  function addStyles() {
    if (document.getElementById("hh-registration-safety-style")) return;
    const style = document.createElement("style");
    style.id = "hh-registration-safety-style";
    style.textContent = `
      #hh-registration-fields {
        display: grid;
        gap: 12px;
        margin-bottom: 14px;
      }
      #hh-registration-fields .hh-registration-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }
      #hh-registration-fields .hh-registration-note {
        margin: 0;
        padding: 10px 12px;
        border: 1px solid rgba(13, 37, 64, .18);
        border-radius: 10px;
        background: rgba(13, 37, 64, .055);
        font-size: .88rem;
        line-height: 1.4;
      }
      #hh-registration-fields .hh-registration-note strong { color: #0D2540; }
      #hh-registration-fields .hh-registration-warning {
        display: none;
        margin: 0;
        padding: 10px 12px;
        border-radius: 10px;
        color: #7A1E1E;
        background: #FFF1F1;
        border: 1px solid #E7B2B2;
        font-size: .88rem;
        line-height: 1.4;
      }
      #hh-registration-fields .hh-registration-warning[data-visible="true"] { display: block; }
      #hh-registration-fields .hh-registration-check {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        font-size: .88rem;
        line-height: 1.35;
      }
      #hh-registration-fields .hh-registration-check input { margin-top: 3px; flex: 0 0 auto; }
      #hh-registration-fields select {
        width: 100%;
        max-width: 100%;
        box-sizing: border-box;
      }
      #hh-registration-fields .hh-registration-honeypot {
        position: absolute !important;
        left: -10000px !important;
        width: 1px !important;
        height: 1px !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
      #hh-registration-gate {
        position: fixed;
        inset: 0;
        z-index: 100050;
        display: none;
        place-items: center;
        overflow: auto;
        padding: 20px;
        background: rgba(8, 18, 31, .72);
        backdrop-filter: blur(3px);
      }
      #hh-registration-gate[data-visible="true"] { display: grid; }
      #hh-registration-gate .hh-registration-card {
        width: min(680px, 100%);
        max-height: calc(100vh - 40px);
        overflow: auto;
        border-radius: 18px;
        padding: 22px;
        background: var(--surface, #fff);
        color: var(--text, #18212A);
        box-shadow: 0 22px 60px rgba(0,0,0,.28);
      }
      #hh-registration-gate h2 { margin: 0 0 8px; }
      #hh-registration-gate p { line-height: 1.45; }
      #hh-registration-gate form { display: grid; gap: 12px; }
      #hh-registration-gate .hh-registration-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }
      #hh-registration-gate label { display: grid; gap: 5px; font-weight: 650; }
      #hh-registration-gate input,
      #hh-registration-gate select {
        width: 100%;
        box-sizing: border-box;
      }
      #hh-registration-gate .hh-registration-check {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        font-weight: 500;
      }
      #hh-registration-gate .hh-registration-check input { width: auto; margin-top: 3px; }
      #hh-registration-gate .hh-registration-error {
        min-height: 1.3em;
        color: #9B1C1C;
        font-weight: 700;
      }
      #hh-registration-gate .hh-registration-actions {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
      }
      /* The post-confirmation gate is a sibling of the auth root; give it
         its own complete palette rather than inheriting conflicting globals. */
      #hh-registration-gate {
        --hh-reg-surface: #FFFFFF;
        --hh-reg-text: #18212A;
        --hh-reg-heading: #0D2540;
        --hh-reg-input: #FFFFFF;
        --hh-reg-border: #718393;
        --hh-reg-note: #EDF3F4;
        --hh-reg-error: #7A1E1E;
        --hh-reg-warning-bg: #FFF1F1;
        --hh-reg-focus: #276B69;
        color-scheme: light;
        box-sizing: border-box;
        overscroll-behavior: contain;
        padding: max(20px, env(safe-area-inset-top)) max(20px, env(safe-area-inset-right)) max(20px, env(safe-area-inset-bottom)) max(20px, env(safe-area-inset-left));
      }
      html[data-theme="dark"] #hh-registration-gate {
        --hh-reg-surface: #102A41;
        --hh-reg-text: #E8EEF2;
        --hh-reg-heading: #F3F6F8;
        --hh-reg-input: #0A2033;
        --hh-reg-border: #8DA7B8;
        --hh-reg-note: #193247;
        --hh-reg-error: #FFD4D1;
        --hh-reg-warning-bg: #4A2526;
        --hh-reg-focus: #82D0CC;
        color-scheme: dark;
      }
      #hh-registration-gate .hh-registration-card {
        max-width: 100%;
        min-width: 0;
        box-sizing: border-box;
        max-height: calc(100dvh - max(20px, env(safe-area-inset-top)) - max(20px, env(safe-area-inset-bottom)));
        overscroll-behavior: contain;
        background: var(--hh-reg-surface);
        color: var(--hh-reg-text);
        overflow-wrap: anywhere;
      }
      #hh-registration-gate h2 {
        color: var(--hh-reg-heading);
        font-size: clamp(1.4rem, 5vw, 1.8rem);
        line-height: 1.25;
      }
      #hh-registration-gate p { color: var(--hh-reg-text); }
      #hh-registration-gate form,
      #hh-registration-gate .hh-registration-grid { min-width: 0; }
      #hh-registration-gate label {
        min-width: 0;
        color: var(--hh-reg-heading);
        font-size: 1rem;
        line-height: 1.4;
      }
      #hh-registration-gate input:not([type="checkbox"]),
      #hh-registration-gate select {
        width: 100%;
        max-width: 100%;
        min-width: 0;
        min-height: 48px;
        box-sizing: border-box;
        padding: 10px 12px;
        color: var(--hh-reg-text);
        -webkit-text-fill-color: var(--hh-reg-text);
        caret-color: var(--hh-reg-text);
        background: var(--hh-reg-input);
        border: 1px solid var(--hh-reg-border);
        border-radius: 10px;
        font: inherit;
        font-size: max(16px, 1rem);
      }
      #hh-registration-gate input[type="date"]::-webkit-date-and-time-value { min-width: 0; text-align: left; }
      #hh-registration-gate input:focus-visible,
      #hh-registration-gate select:focus-visible,
      #hh-registration-gate button:focus-visible {
        outline: 3px solid var(--hh-reg-focus);
        outline-offset: 2px;
      }
      #hh-registration-gate input:-webkit-autofill {
        -webkit-text-fill-color: var(--hh-reg-text);
        box-shadow: 0 0 0 1000px var(--hh-reg-input) inset;
      }
      #hh-registration-gate .hh-registration-note {
        padding: 12px;
        border: 1px solid var(--hh-reg-border);
        border-radius: 10px;
        color: var(--hh-reg-text);
        background: var(--hh-reg-note);
        font-size: .9rem;
        line-height: 1.5;
      }
      #hh-registration-gate .hh-registration-note strong { color: var(--hh-reg-heading); }
      #hh-registration-gate .hh-registration-check { color: var(--hh-reg-text); }
      #hh-registration-gate .hh-registration-check input,
      #hh-auth-root #hh-registration-fields .hh-registration-check input {
        appearance: auto;
        width: 20px;
        height: 20px;
        min-height: 20px;
        max-width: 20px;
        flex: 0 0 20px;
        margin: 3px 0 0;
        padding: 0;
        accent-color: #276B69;
      }
      #hh-registration-gate .hh-registration-check span { min-width: 0; }
      #hh-registration-gate .hh-registration-check[hidden],
      #hh-registration-fields .hh-registration-check[hidden],
      #hh-registration-gate .hh-registration-honeypot { display: none !important; }
      #hh-registration-gate .hh-registration-warning {
        display: none;
        margin: 0;
        padding: 10px 12px;
        color: var(--hh-reg-error);
        background: var(--hh-reg-warning-bg);
        border-radius: 10px;
      }
      #hh-registration-gate .hh-registration-warning[data-visible="true"] { display: block; }
      #hh-registration-gate .hh-registration-error { color: var(--hh-reg-error); }
      #hh-registration-gate .hh-registration-actions button {
        min-height: 48px;
        padding: 12px 20px;
        color: #FFFFFF;
        background: #276B69;
        border: 1px solid transparent;
        border-radius: 10px;
        font: inherit;
        font-weight: 750;
        cursor: pointer;
      }
      #hh-registration-gate .hh-registration-actions button:disabled { opacity: .65; cursor: not-allowed; }
      #hh-auth-root #hh-registration-fields select {
        min-width: 0;
        min-height: 48px;
        padding: 10px 12px;
        color: var(--hh-auth-text);
        background: var(--hh-auth-input);
        border: 1px solid var(--hh-auth-border);
        border-radius: 12px;
        font: inherit;
        font-size: max(16px, 1rem);
      }
      html[data-theme="dark"] #hh-registration-fields .hh-registration-note {
        color: #E8EEF2;
        background: #193247;
        border-color: #8DA7B8;
      }
      html[data-theme="dark"] #hh-registration-fields .hh-registration-note strong { color: #F3F6F8; }
      @media (max-width: 620px) {
        #hh-registration-fields .hh-registration-grid,
        #hh-registration-gate .hh-registration-grid { grid-template-columns: 1fr; }
        #hh-registration-gate {
          padding: 10px;
          padding: max(10px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
          place-items: start center;
        }
        #hh-registration-gate .hh-registration-card {
          max-height: calc(100vh - 20px);
          max-height: calc(100dvh - max(10px, env(safe-area-inset-top)) - max(10px, env(safe-area-inset-bottom)));
          padding: 16px;
        }
        #hh-registration-gate .hh-registration-actions button { width: 100%; }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function ageFromDate(value, now = new Date()) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ""));
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    let age = now.getUTCFullYear() - year;
    const currentMonth = now.getUTCMonth() + 1;
    const currentDay = now.getUTCDate();
    if (currentMonth < month || (currentMonth === month && currentDay < day)) age -= 1;
    return age;
  }

  function countryCodeFrom(form) {
    return String(form.querySelector("[data-hh-reg-country]")?.value || "US").trim().toUpperCase();
  }

  function countryOptionsMarkup(selectedCode = "US") {
    const normalized = String(selectedCode || "US").trim().toUpperCase();
    const selected = COUNTRY_CODE_SET.has(normalized) ? normalized : "US";
    return COUNTRY_OPTIONS
      .map(([code, name]) => `<option value="${code}"${code === selected ? " selected" : ""}>${name}</option>`)
      .join("");
  }

  function formProfile(form) {
    return {
      firstName: String(form.querySelector("[data-hh-reg-first]")?.value || "").trim(),
      lastName: String(form.querySelector("[data-hh-reg-last]")?.value || "").trim(),
      dateOfBirth: String(form.querySelector("[data-hh-reg-dob]")?.value || ""),
      phone: String(form.querySelector("[data-hh-reg-phone]")?.value || "").trim(),
      countryCode: countryCodeFrom(form),
      region: String(form.querySelector("[data-hh-reg-region]")?.value || "").trim(),
      postalCode: String(form.querySelector("[data-hh-reg-postal]")?.value || "").trim(),
      organizationName: String(form.querySelector("[data-hh-reg-organization]")?.value || "").trim(),
      usageType: String(form.querySelector("[data-hh-reg-usage]")?.value || "adult_self"),
      guardianAttestation: form.querySelector("[data-hh-reg-guardian]")?.checked === true,
      adultAccountHolderCertified: form.querySelector("[data-hh-reg-adult]")?.checked === true,
      accuracyCertified: form.querySelector("[data-hh-reg-accuracy]")?.checked === true,
      website: String(form.querySelector("[data-hh-reg-website]")?.value || "").trim()
    };
  }

  function registrationMarkup({ gate = false } = {}) {
    const prefix = gate ? "hh-gate" : "hh-signup";
    return `
      <div class="hh-registration-note">
        <strong>Adult account holder required.</strong> HerdHarbor accounts must be created and managed by someone age 18 or older. If you are under 18, ask your parent or legal guardian to create the account using their own name, birth date, email, and phone number.
      </div>
      <div class="hh-registration-grid">
        <label>Legal first name<input id="${prefix}-first" data-hh-reg-first autocomplete="given-name" maxlength="80" required></label>
        <label>Legal last name<input id="${prefix}-last" data-hh-reg-last autocomplete="family-name" maxlength="80" required></label>
      </div>
      <div class="hh-registration-grid">
        <label>Date of birth<input id="${prefix}-dob" data-hh-reg-dob type="date" autocomplete="bday" required></label>
        <label>Phone number<input id="${prefix}-phone" data-hh-reg-phone type="tel" autocomplete="tel" maxlength="40" required></label>
      </div>
      <div class="hh-registration-grid">
        <label>Country
          <select id="${prefix}-country" data-hh-reg-country autocomplete="country" required>
            ${countryOptionsMarkup("US")}
          </select>
        </label>
      </div>
      <div class="hh-registration-grid">
        <label>State / province / region<input id="${prefix}-region" data-hh-reg-region autocomplete="address-level1" maxlength="80" required></label>
        <label>ZIP / postal code<input id="${prefix}-postal" data-hh-reg-postal autocomplete="postal-code" maxlength="16" required></label>
      </div>
      <label>Farm, rabbitry, club, or business name <span style="font-weight:400">(optional)</span><input id="${prefix}-organization" data-hh-reg-organization autocomplete="organization" maxlength="120"></label>
      <label>Who will primarily use this account?
        <select id="${prefix}-usage" data-hh-reg-usage required>
          <option value="adult_self">Me / my household</option>
          <option value="farm_business">My farm or business</option>
          <option value="guardian_for_minor">A child or teen I supervise</option>
        </select>
      </label>
      <label class="hh-registration-check" data-hh-reg-guardian-wrap hidden>
        <input type="checkbox" data-hh-reg-guardian>
        <span>I am the parent or legal guardian responsible for the minor's HerdHarbor use, or I am the adult account holder acting with the parent/legal guardian's approval.</span>
      </label>
      <label class="hh-registration-check">
        <input type="checkbox" data-hh-reg-adult required>
        <span>I certify that I am at least 18 years old and I am the adult responsible for this HerdHarbor account.</span>
      </label>
      <label class="hh-registration-check">
        <input type="checkbox" data-hh-reg-accuracy required>
        <span>I certify that the registration information I provided is accurate and I agree to HerdHarbor's <a href="https://herdharbor.com/terms/" target="_blank" rel="noopener">Terms</a> and <a href="https://herdharbor.com/privacy/" target="_blank" rel="noopener">Privacy Policy</a>.</span>
      </label>
      <label class="hh-registration-honeypot" aria-hidden="true">Website<input data-hh-reg-website tabindex="-1" autocomplete="off"></label>
      <p class="hh-registration-warning" data-hh-reg-warning></p>
    `;
  }

  function syncConditionalFields(form) {
    const usage = form.querySelector("[data-hh-reg-usage]");
    const guardianWrap = form.querySelector("[data-hh-reg-guardian-wrap]");
    const guardian = form.querySelector("[data-hh-reg-guardian]");

    const guardianNeeded = usage?.value === "guardian_for_minor";
    if (guardianWrap) guardianWrap.hidden = !guardianNeeded;
    if (guardian) guardian.required = guardianNeeded;
  }

  function showAgeWarning(form) {
    const warning = form.querySelector("[data-hh-reg-warning]");
    const dob = form.querySelector("[data-hh-reg-dob]");
    const submit = form.querySelector('button[type="submit"]');
    const age = ageFromDate(dob?.value);
    const blocked = Number.isFinite(age) && age < MINIMUM_AGE;
    if (warning) {
      warning.dataset.visible = blocked ? "true" : "false";
      warning.textContent = blocked
        ? "You cannot create a HerdHarbor account yourself. Ask a parent or legal guardian age 18 or older to create and manage the account using their own information."
        : "";
    }
    if (submit) submit.disabled = blocked;
    return !blocked;
  }

  function validateProfile(form, { showMessage = true } = {}) {
    syncConditionalFields(form);
    const profile = formProfile(form);
    const age = ageFromDate(profile.dateOfBirth);
    const error = (() => {
      if (profile.website) return "Registration could not be completed.";
      if (!/^[\p{L}\p{M}][\p{L}\p{M} .'’-]{0,79}$/u.test(profile.firstName) || !/^[\p{L}\p{M}][\p{L}\p{M} .'’-]{0,79}$/u.test(profile.lastName)) return "Enter the adult account holder's legal first and last name.";
      if (!Number.isFinite(age) || age > 120) return "Enter a valid date of birth.";
      if (age < MINIMUM_AGE) return `The HerdHarbor account holder must be at least ${MINIMUM_AGE}. Ask a parent or legal guardian to create and manage the account.`;
      if (!/^\d{10,15}$/.test(profile.phone.replace(/\D/g, ""))) return "Enter a valid phone number (10–15 digits).";
      if (!/^[A-Z]{2}$/.test(profile.countryCode)) return "Choose a valid country.";
      if (!profile.region || !/^[A-Za-z0-9][A-Za-z0-9 -]{1,14}[A-Za-z0-9]$/.test(profile.postalCode)) return "Enter your state/province/region and a valid ZIP/postal code.";
      if (!["adult_self","farm_business","guardian_for_minor"].includes(profile.usageType)) return "Choose how this account will be used.";
      if (profile.usageType === "guardian_for_minor" && !profile.guardianAttestation) return "The responsible adult must accept the parent/guardian supervision statement.";
      if (!profile.adultAccountHolderCertified || !profile.accuracyCertified) return "Complete both account-holder certifications.";
      return "";
    })();

    if (showMessage) {
      const warning = form.querySelector("[data-hh-reg-warning]");
      if (warning) {
        warning.dataset.visible = error ? "true" : "false";
        warning.textContent = error;
      }
    }
    return { ok: !error, error, profile };
  }

  function writePending(profile, email) {
    email = registrationEmail(email);
    if (!email) return;
    const safe = { ...profile };
    delete safe.website;
    try {
      localStorage.setItem(PENDING_KEY, JSON.stringify({ createdAt: Date.now(), email, profile: safe }));
    } catch {}
  }

  function readPending(email) {
    email = registrationEmail(email);
    if (!email) return null;
    try {
      const parsed = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
      if (!parsed?.createdAt || !parsed.profile || parsed.email !== email) return null;
      if (Date.now() - Number(parsed.createdAt) > PENDING_MAX_AGE_MS) {
        localStorage.removeItem(PENDING_KEY);
        return null;
      }
      return parsed.profile;
    } catch {
      return null;
    }
  }

  function clearPending(email) {
    try {
      const stored = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
      if (stored && (!stored.email || stored.email === registrationEmail(email))) localStorage.removeItem(PENDING_KEY);
    } catch {}
  }

  function fillForm(form, profile) {
    if (!profile) return;
    const values = [
      ["[data-hh-reg-first]", profile.firstName],
      ["[data-hh-reg-last]", profile.lastName],
      ["[data-hh-reg-dob]", profile.dateOfBirth],
      ["[data-hh-reg-phone]", profile.phone],
      ["[data-hh-reg-region]", profile.region],
      ["[data-hh-reg-postal]", profile.postalCode],
      ["[data-hh-reg-organization]", profile.organizationName],
      ["[data-hh-reg-usage]", profile.usageType]
    ];
    for (const [selector, value] of values) {
      const node = form.querySelector(selector);
      if (node && value != null) node.value = String(value);
    }
    const country = form.querySelector("[data-hh-reg-country]");
    const savedCountryCode = String(profile.countryCode || "US").trim().toUpperCase();
    if (country && /^[A-Z]{2}$/.test(savedCountryCode)) {
      const hasOption = Array.from(country.options || []).some((option) => option.value === savedCountryCode);
      if (!hasOption) {
        const savedOption = document.createElement("option");
        savedOption.value = savedCountryCode;
        savedOption.textContent = "Saved country";
        country.appendChild(savedOption);
      }
      country.value = savedCountryCode;
    }
    const guardian = form.querySelector("[data-hh-reg-guardian]");
    const adult = form.querySelector("[data-hh-reg-adult]");
    const accuracy = form.querySelector("[data-hh-reg-accuracy]");
    if (guardian) guardian.checked = profile.guardianAttestation === true;
    if (adult) adult.checked = profile.adultAccountHolderCertified === true;
    if (accuracy) accuracy.checked = profile.accuracyCertified === true;
    syncConditionalFields(form);
    showAgeWarning(form);
  }

  function installSignupFields() {
    const form = document.getElementById("hh-signup-form");
    if (!form || form.dataset.hhRegistrationSafety === VERSION) return Boolean(form);
    addStyles();
    const wrapper = document.createElement("div");
    wrapper.className = "hh-registration-note";
    wrapper.textContent = "Adult account holders only (18+). Confirm your email first, then complete your registration profile and choose your plan once.";
    form.prepend(wrapper);
    form.dataset.hhRegistrationSafety = VERSION;
    return true;
  }

  let registrationPrefill = null;
  let verifiedRegistrationOwner = "";
  let incompleteRegistrationOwner = "";
  function ensureGate() {
    let gate = document.getElementById("hh-registration-gate");
    const owner = String(registrationUser()?.id || "");
    if (gate?.dataset.owner === owner) return gate;
    if (gate) gate.remove();
    gate = document.createElement("div");
    gate.dataset.owner = owner;
    gate.id = "hh-registration-gate";
    gate.setAttribute("role", "dialog");
    gate.setAttribute("aria-modal", "true");
    gate.setAttribute("aria-labelledby", "hh-registration-gate-title");
    gate.innerHTML = `
      <div class="hh-registration-card" tabindex="-1">
        <h2 id="hh-registration-gate-title">Complete your account</h2>
        <p>Before this new HerdHarbor account can be used, the adult account holder must complete the registration profile. If you are under 18, a parent or legal guardian must complete this using their own information.</p>
        <form id="hh-registration-gate-form">
          ${registrationMarkup({ gate: true })}
          <div class="hh-registration-error" data-hh-registration-error aria-live="polite"></div>
          <div class="hh-registration-actions">
            <button class="hh-auth-button hh-auth-primary" type="submit">Complete account</button>
            <button class="hh-auth-button" type="button" data-hh-registration-signout>Sign out</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(gate);
    const form = gate.querySelector("#hh-registration-gate-form");
    fillForm(form, readPending(registrationUser()?.email));
    form.querySelector("[data-hh-reg-dob]")?.addEventListener("input", () => showAgeWarning(form));
    form.querySelector("[data-hh-reg-usage]")?.addEventListener("change", () => syncConditionalFields(form));
    form.addEventListener("submit", submitGateProfile);
    gate.querySelector("[data-hh-registration-signout]")?.addEventListener("click", async () => {
      const button = gate.querySelector("[data-hh-registration-signout]");
      button.disabled = true;
      try {
        if (!await window.HerdHarborCloud.signOutSafely()) {
          const node = form.querySelector("[data-hh-registration-error]");
          if (node) node.textContent = "Sign-out paused to protect local records. Retry after syncing or reconnecting.";
        }
      } catch (error) {
        const node = form.querySelector("[data-hh-registration-error]");
        if (node) node.textContent = error.message || "Sign-out could not be completed.";
      } finally { button.disabled = false; }
    });
    window.HerdHarborReferralPolicy?.installGate?.();
    return gate;
  }

  async function submitGateProfile(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const user = registrationUser(), generation = registrationGeneration;
    const current = () => Boolean(user?.id && registrationUser()?.id === user.id && generation === registrationGeneration && form.isConnected);
    if (!current()) return;
    const errorNode = form.querySelector("[data-hh-registration-error]");
    if (!form.querySelector('[data-hh-registration-choice="gate"]') || !window.HerdHarborReferralPolicy?.completeChoice) {
      window.HerdHarborReferralPolicy?.installGate?.();
      if (errorNode) errorNode.textContent = "Plan selection is loading. Please submit again.";
      return;
    }
    const submit = form.querySelector('button[type="submit"]');
    const result = validateProfile(form);
    if (!result.ok) {
      if (errorNode) errorNode.textContent = result.error;
      return;
    }
    if (form.dataset.hhRegistrationBusy === "1") return;
    form.dataset.hhRegistrationBusy = "1";
    const controls = Array.from(form.querySelectorAll("input,select,button[type=submit]")).filter(control => !control.disabled);
    controls.forEach(control => control.disabled = true);
    try {
      if (errorNode) errorNode.textContent = "Saving plan and referral choice…";
      await window.HerdHarborReferralPolicy.completeChoice(form, user.id);
      if (!current()) return;
      if (errorNode) errorNode.textContent = "Saving secure registration profile…";
      const response = await window.HerdHarborCloud.invokeFunctionWithDiagnostics("registration-profile", {
        action: "complete",
        profile: result.profile
      });
      if (!current()) return;
      if (!response?.complete) throw new Error("The registration profile is not complete yet.");
      // Invalidate checks started before the authoritative completion response.
      // Their late results must not reopen this gate or clear a newer request.
      registrationGeneration += 1;
      statusInFlight = null;
      registrationPrefill = { userId: user.id, ownerName: response.onboardingPrefill?.ownerName || [result.profile.firstName,result.profile.lastName].join(" "), operationName: response.onboardingPrefill?.operationName ?? result.profile.organizationName };
      verifiedRegistrationOwner = user.id;
      incompleteRegistrationOwner = "";
      clearPending(user.email);
      hideGate();
      lastCheckedUserId = String(window.HerdHarborCloud?.getSession?.()?.user?.id || "");
      document.dispatchEvent(new CustomEvent("herdharbor:registration-profile", { detail: response }));
    } catch (error) {
      if (current() && errorNode) errorNode.textContent = error?.message || "The registration profile could not be saved.";
    } finally {
      delete form.dataset.hhRegistrationBusy;
      controls.forEach(control => control.disabled = false);
    }
  }

  function showGate() {
    addStyles();
    const gate = ensureGate();
    gate.dataset.visible = "true";
    document.documentElement.dataset.hhRegistrationRequired = "true";
    setTimeout(() => gate.querySelector(".hh-registration-card")?.focus?.({ preventScroll: true }), 0);
  }

  function hideGate() {
    const gate = document.getElementById("hh-registration-gate");
    if (gate) gate.remove();
    delete document.documentElement.dataset.hhRegistrationRequired;
  }

  async function checkRegistrationStatus({ force = false } = {}) {
    const cloud = window.HerdHarborCloud;
    const user = registrationUser();
    const userId = String(user?.id || "");
    if (!userId) {
      lastCheckedUserId = "";
      hideGate();
      return;
    }
    if (!force && lastCheckedUserId === userId) return;
    if (statusInFlight?.userId === userId) return statusInFlight.promise;
    const generation = registrationGeneration;
    const current = () => registrationGeneration === generation && registrationUser()?.id === userId;
    const promise = Promise.resolve().then(async () => {
      try {
        if (!current()) return;
        const status = await cloud.invokeFunction("registration-profile", { action: "status" });
        if (!current()) return;
        if (status?.complete && status.onboardingPrefill) registrationPrefill = { userId, ownerName: String(status.onboardingPrefill.ownerName || ""), operationName: String(status.onboardingPrefill.operationName || "") };
        // Unknown status is not a negative verification. Retain the last
        // explicit server decision across temporary failures for this owner.
        if (status?.complete === true || status?.required === false) {
          verifiedRegistrationOwner = userId;
          incompleteRegistrationOwner = "";
        } else if (status?.required === true && status?.complete === false) {
          verifiedRegistrationOwner = "";
          incompleteRegistrationOwner = userId;
        } else return;
        if (incompleteRegistrationOwner === userId) {
          showGate();
        } else {
          hideGate();
          if (status?.complete) clearPending(user.email);
        }
        lastCheckedUserId = userId;
        document.dispatchEvent(new CustomEvent("herdharbor:registration-profile", { detail: status }));
      } catch (error) {
        if (current()) console.warn("HerdHarbor registration check could not complete:", error);
        // A temporary network failure must not lock established offline accounts.
      } finally {
        if (statusInFlight?.promise === promise) statusInFlight = null;
      }
    });
    statusInFlight = { userId, promise };
    return promise;
  }

  function resetRegistrationBoundary() {
    registrationGeneration += 1;
    registrationPrefill = null;
    verifiedRegistrationOwner = "";
    incompleteRegistrationOwner = "";
    statusInFlight = null;
    lastCheckedUserId = "";
    hideGate();
  }

  function boot() {
    addStyles();
    let attempts = 0;
    bootTimer = window.setInterval(() => {
      attempts += 1;
      if (installSignupFields() || attempts >= MAX_BOOT_ATTEMPTS) {
        window.clearInterval(bootTimer);
        bootTimer = null;
      }
    }, BOOT_INTERVAL_MS);
    installSignupFields();

    document.addEventListener("click", (event) => {
      if (event.target?.closest?.("#hh-signup-tab")) setTimeout(installSignupFields, 0);
    }, true);

    document.addEventListener("herdharbor:auth-boundary", resetRegistrationBoundary);
    document.addEventListener("herdharbor:auth-session", (event) => {
      if (event.detail?.signedIn === true) void checkRegistrationStatus({ force: true });
      else resetRegistrationBoundary();
    });

    window.addEventListener?.("online", () => {
      if (registrationUser()?.id) void checkRegistrationStatus({ force: true });
    });
    if (window.HerdHarborCloud?.getSession?.()?.user?.id) void checkRegistrationStatus({ force: true });
  }

  window.HerdHarborRegistrationSafety = Object.freeze({
    version: VERSION,
    minimumAge: MINIMUM_AGE,
    validateProfile,
    canStartWorkspace: () => !incompleteRegistrationOwner || incompleteRegistrationOwner !== registrationUser()?.id,
    registrationVerified: () => !!verifiedRegistrationOwner && verifiedRegistrationOwner === registrationUser()?.id,
    getOnboardingPrefill: () => registrationPrefill && registrationPrefill.userId === registrationUser()?.id ? { ...registrationPrefill } : null,
    check: () => checkRegistrationStatus({ force: true }),
    __test: Object.freeze({ ageFromDate, validateProfile, writePending, readPending, clearPending })
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
