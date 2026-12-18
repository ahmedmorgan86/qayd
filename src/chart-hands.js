// The chart of accounts of the HANDS workbook (شجرة الحسابات, 208 accounts), mounted on the
// chart Qayd already had. Every row is [code, name_ar, name_en, type, postable, normal_side,
// parent_code]; the names are the workbook's own, the English is a translation of the same
// account, and the type and side come from the account's root and its طبيعة الرصيد.
//
// The workbook's customer and supplier accounts live in two other sheets (العملاء, الموردين),
// one row per person or company, and are NOT part of this chart: the accounts here are the
// control accounts those ledgers post to (110301 customers - individuals, 210101 aluminium
// suppliers, and so on). No person's name is imported.
export const HANDS_CHART = [
  ['1', 'الأصول', 'Assets', 'asset', false, 'debit', null],
  ['11', 'الأصول المتداولة', 'Current assets', 'asset', false, 'debit', '1'],
  ['1101', 'النقدية بالخزينة', 'Cash on hand', 'asset', false, 'debit', '11'],
  ['110101', 'الخزينة الرئيسية', 'Main cash box', 'asset', true, 'debit', '1101'],
  ['110102', 'خزينة الفرع / المعرض', 'Branch / showroom cash', 'asset', true, 'debit', '1101'],
  ['1102', 'البنوك', 'Banks', 'asset', false, 'debit', '11'],
  ['110201', 'بنك (1) - حساب جاري', 'Bank 1 - current account', 'asset', true, 'debit', '1102'],
  ['110202', 'بنك (2) - حساب جاري', 'Bank 2 - current account', 'asset', true, 'debit', '1102'],
  ['1103', 'العملاء', 'Customers', 'asset', false, 'debit', '11'],
  ['110301', 'العملاء - أهالي (أفراد)', 'Customers - individuals', 'asset', true, 'debit', '1103'],
  ['110303', 'مخصص ديون مشكوك في تحصيلها', 'Provision for doubtful debts', 'asset', true, 'credit', '1103'],
  ['110302', 'العملاء - شركات ومقاولون', 'Customers - companies and contractors', 'asset', true, 'debit', '1103'],
  ['1104', 'أوراق القبض (شيكات واردة)', 'Notes receivable (incoming cheques)', 'asset', false, 'debit', '11'],
  ['110401', 'شيكات تحت التحصيل', 'Cheques under collection', 'asset', true, 'debit', '1104'],
  ['110402', 'شيكات مرتدة', 'Returned cheques', 'asset', true, 'debit', '1104'],
  ['1105', 'المخزون', 'Inventory', 'asset', false, 'debit', '11'],
  ['110501', 'مخزون قطاعات ألوميتال (خامات)', 'Aluminium sections stock (raw)', 'asset', true, 'debit', '1105'],
  ['110502', 'مخزون ألواح وشيتات ألوميتال (خامات)', 'Aluminium sheets stock (raw)', 'asset', true, 'debit', '1105'],
  ['110503', 'مخزون إكسسوارات وملحقات (خامات)', 'Accessories and fittings stock (raw)', 'asset', true, 'debit', '1105'],
  ['110504', 'مخزون زجاج ومرايا', 'Glass and mirrors stock', 'asset', true, 'debit', '1105'],
  ['110505', 'مخزون سكراب ومخلفات', 'Scrap and offcuts stock', 'asset', true, 'debit', '1105'],
  ['110506', 'بضاعة بالطريق', 'Goods in transit', 'asset', true, 'debit', '1105'],
  ['110507', 'مواد تعبئة وتغليف', 'Packing materials', 'asset', true, 'debit', '1105'],
  ['110508', 'مخزون مستلزمات تشغيل المصنع', 'Factory consumables stock', 'asset', true, 'debit', '1105'],
  ['1106', 'سلف وعهد ودفعات مقدمة', 'Advances, custody and prepayments', 'asset', false, 'debit', '11'],
  ['110601', 'سلف العاملين', 'Employee advances', 'asset', true, 'debit', '1106'],
  ['110602', 'عهد نقدية', 'Cash custody', 'asset', true, 'debit', '1106'],
  ['110603', 'دفعات مقدمة للموردين', 'Advances to suppliers', 'asset', true, 'debit', '1106'],
  ['1107', 'مصروفات مدفوعة مقدمًا', 'Prepaid expenses', 'asset', false, 'debit', '11'],
  ['110701', 'إيجار مدفوع مقدمًا', 'Prepaid rent', 'asset', true, 'debit', '1107'],
  ['110702', 'تأمينات ومصروفات أخرى مدفوعة مقدمًا', 'Insurance and other prepaid expenses', 'asset', true, 'debit', '1107'],
  ['1108', 'أرصدة ضريبية ومدينة أخرى', 'Tax and other debit balances', 'asset', false, 'debit', '11'],
  ['110801', 'ضريبة القيمة المضافة - مدخلات', 'VAT - input', 'asset', true, 'debit', '1108'],
  ['110802', 'ضريبة خصم وإضافة (تحت حساب الضريبة)', 'Withholding tax (tax sub-account)', 'asset', true, 'debit', '1108'],
  ['110803', 'تأمينات لدى الغير', 'Insurance held by others', 'asset', true, 'debit', '1108'],
  ['110804', 'أرصدة مدينة أخرى', 'Other debit balances', 'asset', true, 'debit', '1108'],
  ['1109', 'أعمال تحت التنفيذ', 'Work in progress', 'asset', false, 'debit', '11'],
  ['110901', 'أعمال تحت التنفيذ - خامات', 'Work in progress - materials', 'asset', true, 'debit', '1109'],
  ['110902', 'أعمال تحت التنفيذ - عمالة مباشرة', 'Work in progress - direct labour', 'asset', true, 'debit', '1109'],
  ['110903', 'أعمال تحت التنفيذ - مصروفات مباشرة أخرى', 'Work in progress - other direct costs', 'asset', true, 'debit', '1109'],
  ['1110', 'أعمال منفذة لم تُفوتر', 'Work executed, not invoiced', 'asset', false, 'debit', '11'],
  ['111001', 'أعمال منفذة لم تُفوتر (إيراد مستحق)', 'Work executed, not invoiced (accrued revenue)', 'asset', true, 'debit', '1110'],
  ['1111', 'محتجزات لدى العملاء', 'Retentions with customers', 'asset', false, 'debit', '11'],
  ['111101', 'محتجزات لدى العملاء (عقود الشركات)', 'Retentions with customers (company contracts)', 'asset', true, 'debit', '1111'],
  ['12', 'الأصول الثابتة', 'Fixed assets', 'asset', false, 'debit', '1'],
  ['1201', 'الأراضي والمباني', 'Land and buildings', 'asset', false, 'debit', '12'],
  ['120101', 'أراضي', 'Land', 'asset', true, 'debit', '1201'],
  ['120102', 'مباني ومخازن', 'Buildings and stores', 'asset', true, 'debit', '1201'],
  ['1202', 'الآلات والمعدات', 'Machinery and equipment', 'asset', false, 'debit', '12'],
  ['120201', 'ماكينات قص وتقطيع', 'Cutting and profiling machines', 'asset', true, 'debit', '1202'],
  ['120202', 'عدد وأدوات', 'Tools and implements', 'asset', true, 'debit', '1202'],
  ['120203', 'ماكينات تجميع وتشكيل وتثبيت', 'Assembly, forming and fixing machines', 'asset', true, 'debit', '1202'],
  ['120204', 'سقالات ومعدات تركيب بالمواقع', 'Scaffolding and site installation equipment', 'asset', true, 'debit', '1202'],
  ['1203', 'وسائل النقل', 'Vehicles', 'asset', false, 'debit', '12'],
  ['120301', 'سيارات نقل', 'Trucks', 'asset', true, 'debit', '1203'],
  ['120302', 'سيارات ملاكي', 'Passenger cars', 'asset', true, 'debit', '1203'],
  ['1204', 'الأثاث والأجهزة', 'Furniture and equipment', 'asset', false, 'debit', '12'],
  ['120401', 'أثاث وتجهيزات مكتبية', 'Office furniture and fittings', 'asset', true, 'debit', '1204'],
  ['120402', 'أجهزة حاسب وطابعات', 'Computers and printers', 'asset', true, 'debit', '1204'],
  ['1205', 'مجمع الإهلاك', 'Accumulated depreciation', 'asset', false, 'debit', '12'],
  ['120501', 'مجمع إهلاك المباني', 'Accumulated depreciation - buildings', 'asset', true, 'credit', '1205'],
  ['120502', 'مجمع إهلاك الآلات والمعدات', 'Accumulated depreciation - machinery', 'asset', true, 'credit', '1205'],
  ['120503', 'مجمع إهلاك وسائل النقل', 'Accumulated depreciation - vehicles', 'asset', true, 'credit', '1205'],
  ['120504', 'مجمع إهلاك الأثاث والأجهزة', 'Accumulated depreciation - furniture and equipment', 'asset', true, 'credit', '1205'],
  ['2', 'الالتزامات', 'Liabilities', 'liability', false, 'credit', null],
  ['21', 'الالتزامات المتداولة', 'Current liabilities', 'liability', false, 'credit', '2'],
  ['2101', 'الموردون', 'Suppliers', 'liability', false, 'credit', '21'],
  ['210101', 'موردو ألوميتال + اكسسوار', 'Aluminium and accessories suppliers', 'liability', true, 'credit', '2101'],
  ['210102', 'موردو P.V.C + اكسسوار', 'PVC and accessories suppliers', 'liability', true, 'credit', '2101'],
  ['210103', 'موردو بيليسيه', 'Pellesse suppliers', 'liability', true, 'credit', '2101'],
  ['210104', 'موردو فايبر', 'Fibre suppliers', 'liability', true, 'credit', '2101'],
  ['210105', 'موردو كلادينج', 'Cladding suppliers', 'liability', true, 'credit', '2101'],
  ['210106', 'موردو زجاج', 'Glass suppliers', 'liability', true, 'credit', '2101'],
  ['210107', 'موردو حديد', 'Steel suppliers', 'liability', true, 'credit', '2101'],
  ['210108', 'موردو كوبستا', 'Cobsta suppliers', 'liability', true, 'credit', '2101'],
  ['210109', 'موردو إكسسوارات وملحقات', 'Accessories and fittings suppliers', 'liability', true, 'credit', '2101'],
  ['210110', 'موردو بامبو', 'Bamboo suppliers', 'liability', true, 'credit', '2101'],
  ['210111', 'مقاولو الباطن (تركيب وأعمال خارجية)', 'Subcontractors (installation and external works)', 'liability', true, 'credit', '2101'],
  ['2102', 'أوراق الدفع (شيكات صادرة)', 'Notes payable (issued cheques)', 'liability', false, 'credit', '21'],
  ['210201', 'شيكات صادرة تحت الدفع', 'Cheques issued, pending payment', 'liability', true, 'credit', '2102'],
  ['2103', 'دفعات مقدمة من العملاء', 'Advances from customers', 'liability', false, 'credit', '21'],
  ['210301', 'دفعات مقدمة من العملاء - أهالي', 'Advances from customers - individuals', 'liability', true, 'credit', '2103'],
  ['210302', 'دفعات مقدمة من العملاء - شركات', 'Advances from customers - companies', 'liability', true, 'credit', '2103'],
  ['2104', 'مصروفات مستحقة', 'Accrued expenses', 'liability', false, 'credit', '21'],
  ['210401', 'رواتب وأجور الإدارة مستحقة', 'Administrative salaries and wages accrued', 'liability', true, 'credit', '2104'],
  ['210402', 'إيجار مستحق', 'Rent accrued', 'liability', true, 'credit', '2104'],
  ['210403', 'كهرباء ومياه وغاز مستحقة', 'Electricity, water and gas accrued', 'liability', true, 'credit', '2104'],
  ['210404', 'مصروفات مستحقة أخرى', 'Other accrued expenses', 'liability', true, 'credit', '2104'],
  ['210405', 'أجور عمالة المصنع والتركيب مستحقة', 'Factory and installation labour accrued', 'liability', true, 'credit', '2104'],
  ['2105', 'التزامات ضريبية وتأمينية', 'Tax and insurance liabilities', 'liability', false, 'credit', '21'],
  ['210501', 'ضريبة القيمة المضافة - مخرجات', 'VAT - output', 'liability', true, 'credit', '2105'],
  ['210502', 'ضريبة كسب العمل (المرتبات)', 'Payroll tax (salaries)', 'liability', true, 'credit', '2105'],
  ['210503', 'تأمينات اجتماعية - حصة الشركة', 'Social insurance - company share', 'liability', true, 'credit', '2105'],
  ['210504', 'تأمينات اجتماعية - حصة العاملين', 'Social insurance - employee share', 'liability', true, 'credit', '2105'],
  ['210505', 'ضريبة الدخل المستحقة', 'Income tax payable', 'liability', true, 'credit', '2105'],
  ['210506', 'ضريبة الدمغة والرسوم المستحقة', 'Stamp duty and fees payable', 'liability', true, 'credit', '2105'],
  ['2106', 'قروض وتسهيلات قصيرة الأجل', 'Short-term loans and facilities', 'liability', false, 'credit', '21'],
  ['210601', 'بنك - حساب مكشوف', 'Bank overdraft', 'liability', true, 'credit', '2106'],
  ['210602', 'أقساط قروض مستحقة خلال سنة', 'Loan instalments due within a year', 'liability', true, 'credit', '2106'],
  ['2107', 'محتجزات للغير', 'Retentions payable', 'liability', false, 'credit', '21'],
  ['210701', 'محتجزات لمقاولي الباطن', 'Retentions payable to subcontractors', 'liability', true, 'credit', '2107'],
  ['22', 'الالتزامات طويلة الأجل', 'Long-term liabilities', 'liability', false, 'credit', '2'],
  ['2201', 'القروض طويلة الأجل', 'Long-term loans', 'liability', false, 'credit', '22'],
  ['220101', 'قرض بنكي (1)', 'Bank loan 1', 'liability', true, 'credit', '2201'],
  ['220102', 'قروض من أطراف أخرى', 'Loans from other parties', 'liability', true, 'credit', '2201'],
  ['3', 'حقوق الملكية', 'Equity', 'equity', false, 'credit', null],
  ['31', 'حقوق المالك', 'Owner\'s equity', 'equity', false, 'credit', '3'],
  ['3101', 'رأس المال', 'Capital', 'equity', false, 'credit', '31'],
  ['310101', 'رأس مال المالك', 'Owner\'s capital', 'equity', true, 'credit', '3101'],
  ['3102', 'جاري المالك', 'Owner\'s current account', 'equity', false, 'credit', '31'],
  ['310201', 'مسحوبات المالك الشخصية', 'Owner\'s personal drawings', 'equity', true, 'debit', '3102'],
  ['310202', 'إيداعات المالك', 'Owner\'s deposits', 'equity', true, 'credit', '3102'],
  ['3103', 'الأرباح والأرصدة الافتتاحية', 'Profits and opening balances', 'equity', false, 'credit', '31'],
  ['310301', 'أرباح (خسائر) مرحّلة', 'Retained profits (losses)', 'equity', true, 'credit', '3103'],
  ['310302', 'أرباح (خسائر) العام الجاري', 'Current year profit (loss)', 'equity', true, 'credit', '3103'],
  ['310303', 'فروق الحصر والأرصدة الافتتاحية (مؤقت)', 'Stocktake differences and opening balances (temporary)', 'equity', true, 'credit', '3103'],
  ['4', 'الإيرادات', 'Revenue', 'revenue', false, 'credit', null],
  ['41', 'إيرادات النشاط', 'Operating revenue', 'revenue', false, 'credit', '4'],
  ['4101', 'المبيعات', 'Sales', 'revenue', false, 'credit', '41'],
  ['410101', 'إيرادات أبواب وشبابيك ألوميتال', 'Aluminium doors and windows revenue', 'revenue', true, 'credit', '4101'],
  ['410102', 'إيرادات واجهات وبلكونات وتقفيل', 'Facades, balconies and enclosures revenue', 'revenue', true, 'credit', '4101'],
  ['410103', 'إيرادات مطابخ ودواليب ألوميتال', 'Aluminium kitchens and wardrobes revenue', 'revenue', true, 'credit', '4101'],
  ['410104', 'إيرادات أعمال أخرى (قواطيع، حواجز، سلالم)', 'Other works revenue (partitions, barriers, stairs)', 'revenue', true, 'credit', '4101'],
  ['410105', 'مبيعات سكراب', 'Scrap sales', 'revenue', true, 'credit', '4101'],
  ['410106', 'مبيعات خامات وإكسسوارات (بيع مباشر)', 'Materials and accessories sales (direct)', 'revenue', true, 'credit', '4101'],
  ['410107', 'إيرادات صيانة وتركيب منفصل', 'Separate maintenance and installation revenue', 'revenue', true, 'credit', '4101'],
  ['4102', 'مردودات وخصومات المبيعات', 'Sales returns and discounts', 'revenue', false, 'credit', '41'],
  ['410201', 'مردودات المبيعات', 'Sales returns', 'revenue', true, 'debit', '4102'],
  ['410202', 'خصم مسموح به', 'Discounts allowed', 'revenue', true, 'debit', '4102'],
  ['410203', 'خصومات وتخفيضات على الأعمال', 'Work discounts and reductions', 'revenue', true, 'debit', '4102'],
  ['42', 'الإيرادات الأخرى', 'Other revenue', 'revenue', false, 'credit', '4'],
  ['4201', 'إيرادات أخرى', 'Other revenue', 'revenue', false, 'credit', '42'],
  ['420101', 'فوائد دائنة', 'Interest received', 'revenue', true, 'credit', '4201'],
  ['420102', 'أرباح بيع أصول ثابتة', 'Gain on disposal of fixed assets', 'revenue', true, 'credit', '4201'],
  ['420103', 'أرباح فروق جرد المخزون', 'Inventory count gains', 'revenue', true, 'credit', '4201'],
  ['420104', 'إيرادات متنوعة', 'Miscellaneous revenue', 'revenue', true, 'credit', '4201'],
  ['5', 'المصروفات', 'Expenses', 'expense', false, 'debit', null],
  ['51', 'تكلفة الإنتاج والمشاريع', 'Production and project cost', 'expense', false, 'debit', '5'],
  ['5101', 'تكلفة الخامات المستهلكة', 'Cost of materials consumed', 'expense', false, 'debit', '51'],
  ['510101', 'تكلفة قطاعات ألوميتال', 'Aluminium sections cost', 'expense', true, 'debit', '5101'],
  ['510102', 'تكلفة ألواح وشيتات', 'Sheets and plates cost', 'expense', true, 'debit', '5101'],
  ['510103', 'تكلفة إكسسوارات وملحقات', 'Accessories and fittings cost', 'expense', true, 'debit', '5101'],
  ['510104', 'تكلفة زجاج ومرايا', 'Glass and mirrors cost', 'expense', true, 'debit', '5101'],
  ['510105', 'مستلزمات تشغيل مستهلكة', 'Consumable operating supplies', 'expense', true, 'debit', '5101'],
  ['5102', 'العمالة المباشرة', 'Direct labour', 'expense', false, 'debit', '51'],
  ['510201', 'أجور عمال المصنع', 'Factory workers\' wages', 'expense', true, 'debit', '5102'],
  ['510202', 'أجور فنيي التركيب والمواقع', 'Installation technicians\' wages', 'expense', true, 'debit', '5102'],
  ['510203', 'حوافز وعمل إضافي للعمالة المباشرة', 'Direct labour incentives and overtime', 'expense', true, 'debit', '5102'],
  ['510204', 'تأمينات اجتماعية - حصة الشركة (عمالة مباشرة)', 'Social insurance - company share (direct labour)', 'expense', true, 'debit', '5102'],
  ['5103', 'مقاولو الباطن', 'Subcontractors', 'expense', false, 'debit', '51'],
  ['510301', 'مقاولو تركيب من الباطن', 'Installation subcontractors', 'expense', true, 'debit', '5103'],
  ['510302', 'مقاولو أعمال أخرى من الباطن', 'Other works subcontractors', 'expense', true, 'debit', '5103'],
  ['5104', 'مصروفات تصنيع غير مباشرة', 'Manufacturing overheads', 'expense', false, 'debit', '51'],
  ['510401', 'إيجار المصنع', 'Factory rent', 'expense', true, 'debit', '5104'],
  ['510402', 'كهرباء وغاز ومياه المصنع', 'Factory electricity, gas and water', 'expense', true, 'debit', '5104'],
  ['510403', 'صيانة الماكينات والعدد', 'Machine and tool maintenance', 'expense', true, 'debit', '5104'],
  ['510404', 'إهلاك ماكينات ومعدات المصنع', 'Depreciation of factory machinery and equipment', 'expense', true, 'debit', '5104'],
  ['510405', 'نقل وشحن خامات واردة', 'Inbound freight of materials', 'expense', true, 'debit', '5104'],
  ['510406', 'انتقالات ومبيت عمالة المواقع', 'Site labour travel and accommodation', 'expense', true, 'debit', '5104'],
  ['510407', 'عجز وتلف وهالك خامات', 'Material shortage, damage and wastage', 'expense', true, 'debit', '5104'],
  ['510408', 'إيجار المخزن', 'Warehouse rent', 'expense', true, 'debit', '5104'],
  ['52', 'مصروفات البيع والتوزيع', 'Selling and distribution expenses', 'expense', false, 'debit', '5'],
  ['5201', 'مصروفات البيع والتوزيع', 'Selling and distribution expenses', 'expense', false, 'debit', '52'],
  ['520101', 'نقل وتوصيل للعملاء', 'Delivery to customers', 'expense', true, 'debit', '5201'],
  ['520102', 'عمولات مبيعات', 'Sales commissions', 'expense', true, 'debit', '5201'],
  ['520103', 'دعاية وإعلان', 'Advertising and promotion', 'expense', true, 'debit', '5201'],
  ['520104', 'مرتبات وحوافز مندوبي المبيعات', 'Sales representatives\' salaries and incentives', 'expense', true, 'debit', '5201'],
  ['520105', 'وقود وصيانة سيارات النقل', 'Fuel and maintenance of delivery vehicles', 'expense', true, 'debit', '5201'],
  ['520106', 'معاينات وقياسات وعروض أسعار', 'Site surveys, measurements and quotations', 'expense', true, 'debit', '5201'],
  ['53', 'المصروفات الإدارية والعمومية', 'Administrative and general expenses', 'expense', false, 'debit', '5'],
  ['5301', 'المرتبات والأجور (إدارة وعمومية)', 'Salaries and wages (administration and general)', 'expense', false, 'debit', '53'],
  ['530101', 'مرتبات وأجور إدارية', 'Administrative salaries and wages', 'expense', true, 'debit', '5301'],
  ['530102', 'بدلات وحوافز وعمل إضافي', 'Allowances, incentives and overtime', 'expense', true, 'debit', '5301'],
  ['530103', 'مكافآت', 'Bonuses', 'expense', true, 'debit', '5301'],
  ['530104', 'تأمينات اجتماعية - حصة الشركة', 'Social insurance - company share', 'expense', true, 'debit', '5301'],
  ['530105', 'انتقالات ووجبات العاملين', 'Staff travel and meals', 'expense', true, 'debit', '5301'],
  ['5302', 'مصروفات المقر', 'Premises expenses', 'expense', false, 'debit', '53'],
  ['530201', 'إيجار', 'Rent', 'expense', true, 'debit', '5302'],
  ['530202', 'كهرباء ومياه وغاز', 'Electricity, water and gas', 'expense', true, 'debit', '5302'],
  ['530203', 'اتصالات وإنترنت', 'Telephone and internet', 'expense', true, 'debit', '5302'],
  ['530204', 'صيانة وإصلاحات', 'Repairs and maintenance', 'expense', true, 'debit', '5302'],
  ['530205', 'أدوات مكتبية ومطبوعات ونظافة', 'Office supplies, printing and cleaning', 'expense', true, 'debit', '5302'],
  ['5303', 'مصروفات مهنية وحكومية', 'Professional and government expenses', 'expense', false, 'debit', '53'],
  ['530301', 'أتعاب محاسب ومستشار ضريبي', 'Accountant and tax adviser fees', 'expense', true, 'debit', '5303'],
  ['530302', 'أتعاب قانونية', 'Legal fees', 'expense', true, 'debit', '5303'],
  ['530303', 'رسوم حكومية وتراخيص واشتراكات', 'Government fees, licences and subscriptions', 'expense', true, 'debit', '5303'],
  ['530304', 'ضريبة دمغة ورسوم', 'Stamp duty and fees', 'expense', true, 'debit', '5303'],
  ['530305', 'برامج وتراخيص إلكترونية', 'Software and electronic licences', 'expense', true, 'debit', '5303'],
  ['530306', 'مصروفات متنوعة', 'Miscellaneous expenses', 'expense', true, 'debit', '5303'],
  ['5304', 'الإهلاك', 'Depreciation', 'expense', false, 'debit', '53'],
  ['530401', 'إهلاك المباني', 'Depreciation of buildings', 'expense', true, 'debit', '5304'],
  ['530403', 'إهلاك وسائل النقل', 'Depreciation of vehicles', 'expense', true, 'debit', '5304'],
  ['530404', 'إهلاك الأثاث والأجهزة', 'Depreciation of furniture and equipment', 'expense', true, 'debit', '5304'],
  ['5305', 'الديون المعدومة', 'Bad debts', 'expense', false, 'debit', '53'],
  ['530501', 'ديون معدومة', 'Bad debts written off', 'expense', true, 'debit', '5305'],
  ['530502', 'مخصص ديون مشكوك في تحصيلها (مصروف)', 'Provision for doubtful debts (expense)', 'expense', true, 'debit', '5305'],
  ['54', 'المصروفات التمويلية', 'Finance expenses', 'expense', false, 'debit', '5'],
  ['5401', 'فوائد وعمولات بنكية', 'Interest and bank charges', 'expense', false, 'debit', '54'],
  ['540101', 'فوائد قروض وتسهيلات', 'Interest on loans and facilities', 'expense', true, 'debit', '5401'],
  ['540102', 'عمولات ومصروفات بنكية', 'Bank commissions and charges', 'expense', true, 'debit', '5401'],
  ['55', 'مصروفات أخرى', 'Other expenses', 'expense', false, 'debit', '5'],
  ['5501', 'مصروفات أخرى', 'Other expenses', 'expense', false, 'debit', '55'],
  ['550101', 'خسائر بيع أصول ثابتة', 'Loss on disposal of fixed assets', 'expense', true, 'debit', '5501'],
  ['550102', 'غرامات وجزاءات', 'Fines and penalties', 'expense', true, 'debit', '5501'],
  ['550103', 'مصروفات سنوات سابقة', 'Prior years\' expenses', 'expense', true, 'debit', '5501'],
  ['550104', 'مصروفات غير مبوبة (مؤقت - تُراجع شهريًا)', 'Unclassified expenses (temporary - reviewed monthly)', 'expense', true, 'debit', '5501'],
  ['550105', 'مصروف زكاه المال', 'Zakat expense', 'expense', true, 'debit', '5501'],
  ['550106', 'مصروف تبرعات وصدقات', 'Donations and charity expense', 'expense', true, 'debit', '5501'],
];

// Where an account Qayd already had means the same thing as an account in the workbook, the
// existing code adopts the workbook's name and place in the tree. The code itself never
// changes: documents, journal lines and balances point at it. The value is the workbook code.
export const HANDS_MOUNT = {
  '1000': '1',      // الأصول
  '1100': '1101',   // النقدية بالخزينة
  '1110': '1102',   // البنوك
  '1200': '1103',   // العملاء
  '1300': '1105',   // المخزون
  '1400': '110801', // ضريبة القيمة المضافة - مدخلات
  '1500': '12',     // الأصول الثابتة (يبقى حسابًا قابلًا للترحيل تحت باب الأصول الثابتة)
  '2000': '2',      // الالتزامات
  '2100': '2101',   // الموردون
  '2200': '210501', // ضريبة القيمة المضافة - مخرجات
  '2300': '210502', // ضريبة كسب العمل
  '2400': '210503', // تأمينات اجتماعية - حصة الشركة
  '3000': '3',      // حقوق الملكية
  '3100': '3101',   // رأس المال
  '3200': '310301', // الأرباح المرحلة
  '4000': '4',      // الإيرادات
  '4100': '4101',   // المبيعات
  '4200': '4201',   // إيرادات أخرى
  '4900': '4102',   // مردودات وخصومات المبيعات
  '5000': '5',      // المصروفات
  '5100': '51',     // تكلفة الإنتاج والمشاريع
  '5200': '53',     // المصروفات الإدارية والعمومية
  '5300': '52',     // مصروفات البيع والتوزيع
  '5400': '5304',   // الإهلاك
  '5500': '540102', // عمولات ومصروفات بنكية
};

// What mounting this chart on a company means, in two lists: the accounts that already exist
// and take the workbook's name and place, and the accounts that do not exist yet. An account
// that exists keeps its code, its type, its postable flag and its side - documents, journal
// lines and balances point at the code, and none of them may move.
export function mountPlan(existingCodes) {
  const mounted = new Map();
  for (const [ours, hands] of Object.entries(HANDS_MOUNT)) mounted.set(hands, ours);
  const codeOf = (handsCode) => mounted.get(handsCode) || fixCode(handsCode);
  const have = new Set(existingCodes);
  const rowOf = new Map(HANDS_CHART.map((r) => [r[0], r]));
  const updates = [];
  for (const [ours, hands] of Object.entries(HANDS_MOUNT)) {
    const row = rowOf.get(hands);
    if (!row || !have.has(ours)) continue;
    updates.push({
      code: ours,
      name_ar: row[1],
      name_en: row[2],
      parent_code: row[6] ? codeOf(row[6]) : null,
    });
  }
  const inserts = HANDS_CHART.filter((r) => !mounted.has(r[0])).map((r) => ({
    code: fixCode(r[0]),
    name_ar: r[1],
    name_en: r[2],
    type: r[3],
    postable: r[4] ? 1 : 0,
    normal_side: r[5],
    parent_code: r[6] ? codeOf(r[6]) : null,
  }));
  return { updates, inserts };
}

// One code in the workbook is already taken in Qayd by an account that carries postings: the
// workbook's 1110 «أعمال منفذة لم تُفوتر» against Qayd's 1110 «البنك». A code with postings never
// moves, so the workbook's account takes the next free number in the same branch (1112) and its
// child keeps its own code. This is the only deviation from the workbook's numbering.
export const HANDS_CODE_FIX = { '1110': '1112' };
const fixCode = (code) => HANDS_CODE_FIX[code] || code;


// Qayd's first chart was written before the workbook arrived, and 25 of its codes differ from the
// workbook's. The workbook is the chart the owner reads and files against, so its codes win: each
// account is renamed to the workbook's code and every reference to it follows in the same
// transaction. 52 and 53 are the pair that matters most: the workbook's 52 is administrative and
// 53 is selling, and Qayd had them the other way round.
export const HANDS_RENAME = {
  '1': '1000', '1101': '1100', '1102': '1110', '1103': '1200', '1105': '1300',
  '110801': '1400', '12': '1500', '2': '2000', '2101': '2100', '210501': '2200',
  '210502': '2300', '210503': '2400', '3': '3000', '3101': '3100', '310301': '3200',
  '4': '4000', '4101': '4100', '4201': '4200', '4102': '4900', '5': '5000',
  '51': '5100', '53': '5200', '52': '5300', '5304': '5400', '540102': '5500',
};

export const CHART_VERSION = 'hands-2';
