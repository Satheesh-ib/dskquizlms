-- Seed: industry_master — ISIC Rev 4 core codes mapped to Indian job portal context
INSERT INTO industry_master (industry_code, industry_name, section_code, section_name, portal_display, status)
VALUES
  -- A: Agriculture, Forestry and Fishing
  ('A01', 'Crop and Animal Production', 'A', 'Agriculture, Forestry and Fishing', 'Agriculture', 'active'),
  ('A03', 'Fishing and Aquaculture',    'A', 'Agriculture, Forestry and Fishing', 'Agriculture', 'active'),

  -- B: Mining and Quarrying
  ('B05', 'Mining of Coal and Lignite', 'B', 'Mining and Quarrying', 'Mining & Metals', 'active'),
  ('B06', 'Extraction of Crude Petroleum and Natural Gas', 'B', 'Mining and Quarrying', 'Oil & Energy', 'active'),

  -- C: Manufacturing
  ('C10', 'Manufacture of Food Products',         'C', 'Manufacturing', 'Food & Beverage', 'active'),
  ('C13', 'Manufacture of Textiles',              'C', 'Manufacturing', 'Textiles & Apparel', 'active'),
  ('C17', 'Manufacture of Paper and Paper Products', 'C', 'Manufacturing', 'Manufacturing', 'active'),
  ('C20', 'Manufacture of Chemicals',             'C', 'Manufacturing', 'Chemicals', 'active'),
  ('C21', 'Manufacture of Pharmaceuticals',       'C', 'Manufacturing', 'Pharmaceuticals', 'active'),
  ('C22', 'Manufacture of Rubber and Plastic',    'C', 'Manufacturing', 'Manufacturing', 'active'),
  ('C24', 'Manufacture of Basic Metals',          'C', 'Manufacturing', 'Mining & Metals', 'active'),
  ('C25', 'Manufacture of Fabricated Metal Products', 'C', 'Manufacturing', 'Manufacturing', 'active'),
  ('C26', 'Manufacture of Computer and Electronic Products', 'C', 'Manufacturing', 'Electronics', 'active'),
  ('C27', 'Manufacture of Electrical Equipment', 'C', 'Manufacturing', 'Electronics', 'active'),
  ('C28', 'Manufacture of Machinery and Equipment', 'C', 'Manufacturing', 'Machinery', 'active'),
  ('C29', 'Manufacture of Motor Vehicles',        'C', 'Manufacturing', 'Automotive', 'active'),
  ('C30', 'Manufacture of Other Transport Equipment', 'C', 'Manufacturing', 'Automotive', 'active'),

  -- D: Electricity, Gas, Steam
  ('D35', 'Electricity, Gas, Steam and Air Conditioning Supply', 'D', 'Electricity, Gas, Steam', 'Oil & Energy', 'active'),

  -- E: Water Supply
  ('E36', 'Water Collection, Treatment and Supply', 'E', 'Water Supply', 'Utilities', 'active'),
  ('E38', 'Waste Collection and Disposal',          'E', 'Water Supply', 'Utilities', 'active'),

  -- F: Construction
  ('F41', 'Construction of Buildings',            'F', 'Construction', 'Construction', 'active'),
  ('F42', 'Civil Engineering',                    'F', 'Construction', 'Construction', 'active'),

  -- G: Wholesale and Retail Trade
  ('G45', 'Wholesale and Retail Trade of Motor Vehicles', 'G', 'Wholesale and Retail Trade', 'Automotive', 'active'),
  ('G46', 'Wholesale Trade',                              'G', 'Wholesale and Retail Trade', 'Retail', 'active'),
  ('G47', 'Retail Trade',                                 'G', 'Wholesale and Retail Trade', 'Retail', 'active'),

  -- H: Transportation and Storage
  ('H49', 'Land Transport and Transport via Pipelines', 'H', 'Transportation and Storage', 'Transportation', 'active'),
  ('H50', 'Water Transport',                            'H', 'Transportation and Storage', 'Transportation', 'active'),
  ('H51', 'Air Transport',                              'H', 'Transportation and Storage', 'Airlines & Aviation', 'active'),
  ('H52', 'Warehousing and Support for Transportation', 'H', 'Transportation and Storage', 'Logistics', 'active'),
  ('H53', 'Postal and Courier Activities',              'H', 'Transportation and Storage', 'Logistics', 'active'),

  -- I: Accommodation and Food Service
  ('I55', 'Accommodation',                        'I', 'Accommodation and Food Service', 'Hospitality', 'active'),
  ('I56', 'Food and Beverage Service Activities', 'I', 'Accommodation and Food Service', 'Food & Beverage', 'active'),

  -- J: Information and Communication
  ('J58', 'Publishing Activities',                'J', 'Information and Communication', 'Media & Entertainment', 'active'),
  ('J59', 'Motion Picture and Video Production',  'J', 'Information and Communication', 'Media & Entertainment', 'active'),
  ('J60', 'Broadcasting Activities',              'J', 'Information and Communication', 'Media & Entertainment', 'active'),
  ('J61', 'Telecommunications',                   'J', 'Information and Communication', 'Telecommunications', 'active'),
  ('J62', 'Computer Programming and Consultancy', 'J', 'Information and Communication', 'Information Technology', 'active'),
  ('J63', 'Information Service Activities',       'J', 'Information and Communication', 'Internet', 'active'),

  -- K: Financial and Insurance Activities
  ('K64', 'Financial Service Activities',         'K', 'Financial and Insurance', 'Financial Services', 'active'),
  ('K65', 'Insurance and Pension Funding',        'K', 'Financial and Insurance', 'Insurance', 'active'),
  ('K66', 'Auxiliary Financial Services',         'K', 'Financial and Insurance', 'Financial Services', 'active'),

  -- L: Real Estate Activities
  ('L68', 'Real Estate Activities',               'L', 'Real Estate', 'Real Estate', 'active'),

  -- M: Professional, Scientific and Technical
  ('M69', 'Legal and Accounting Activities',      'M', 'Professional and Technical', 'Legal', 'active'),
  ('M70', 'Activities of Head Offices and Management Consultancy', 'M', 'Professional and Technical', 'Management Consulting', 'active'),
  ('M71', 'Architectural and Engineering Activities', 'M', 'Professional and Technical', 'Engineering', 'active'),
  ('M72', 'Scientific Research and Development',  'M', 'Professional and Technical', 'Research', 'active'),
  ('M73', 'Advertising and Market Research',      'M', 'Professional and Technical', 'Marketing & Advertising', 'active'),
  ('M74', 'Other Professional Activities',        'M', 'Professional and Technical', 'Professional Services', 'active'),

  -- N: Administrative and Support
  ('N77', 'Rental and Leasing Activities',        'N', 'Administrative and Support', 'Professional Services', 'active'),
  ('N78', 'Employment Activities',                'N', 'Administrative and Support', 'Staffing & Recruiting', 'active'),
  ('N79', 'Travel Agency and Tour Operator',      'N', 'Administrative and Support', 'Travel & Tourism', 'active'),
  ('N80', 'Security and Investigation Activities','N', 'Administrative and Support', 'Professional Services', 'active'),
  ('N82', 'Office Administration and Support',    'N', 'Administrative and Support', 'Professional Services', 'active'),

  -- O: Public Administration and Defence
  ('O84', 'Public Administration and Defence',    'O', 'Public Administration', 'Government & Public Sector', 'active'),

  -- P: Education
  ('P85', 'Education',                            'P', 'Education', 'Education & Training', 'active'),

  -- Q: Human Health and Social Work
  ('Q86', 'Human Health Activities',              'Q', 'Human Health and Social Work', 'Healthcare', 'active'),
  ('Q87', 'Residential Care Activities',          'Q', 'Human Health and Social Work', 'Healthcare', 'active'),
  ('Q88', 'Social Work Activities',               'Q', 'Human Health and Social Work', 'Non-profit', 'active'),

  -- R: Arts, Entertainment and Recreation
  ('R90', 'Creative, Arts and Entertainment',     'R', 'Arts, Entertainment', 'Media & Entertainment', 'active'),
  ('R91', 'Libraries, Archives, Museums',         'R', 'Arts, Entertainment', 'Non-profit', 'active'),
  ('R92', 'Gambling and Betting Activities',      'R', 'Arts, Entertainment', 'Entertainment', 'active'),
  ('R93', 'Sports and Recreation Activities',     'R', 'Arts, Entertainment', 'Sports', 'active'),

  -- S: Other Service Activities
  ('S94', 'Membership Organisations',             'S', 'Other Service', 'Non-profit', 'active'),
  ('S95', 'Repair of Computers and Equipment',    'S', 'Other Service', 'Information Technology', 'active'),
  ('S96', 'Other Personal Service Activities',    'S', 'Other Service', 'Consumer Services', 'active'),

  -- Extra: Indian-specific / popular job portal categories
  ('X01', 'E-Commerce / Online Marketplace',      'X', 'Digital Economy', 'Internet', 'active'),
  ('X02', 'EdTech / Online Education',            'X', 'Digital Economy', 'Education & Training', 'active'),
  ('X03', 'FinTech',                              'X', 'Digital Economy', 'Financial Services', 'active'),
  ('X04', 'HealthTech / MedTech',                 'X', 'Digital Economy', 'Healthcare', 'active'),
  ('X05', 'AgriTech',                             'X', 'Digital Economy', 'Agriculture', 'active'),
  ('X06', 'Defence & Aerospace',                  'X', 'Specialised', 'Government & Public Sector', 'active'),
  ('X07', 'NGO / Non-profit',                     'X', 'Specialised', 'Non-profit', 'active'),
  ('X08', 'Startup / Venture-backed Company',     'X', 'Digital Economy', 'Internet', 'active')
ON CONFLICT (industry_code) DO NOTHING;
