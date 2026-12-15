import { addDaysToDateString, toLocalDateString } from './calculations.js';

export function createDemoDataset(now = new Date()) {
  const today = toLocalDateString(now);
  const yesterday = addDaysToDateString(today, -1);
  const inTwoDays = addDaysToDateString(today, 2);
  const inThreeDays = addDaysToDateString(today, 3);
  const sevenDaysAgo = addDaysToDateString(today, -7);
  const fourDaysAgo = addDaysToDateString(today, -4);

  const cohorts = [
    {
      cohortId: 'cohort-c57-hfd',
      name: 'C57BL/6J 代谢与肝损伤队列 #01',
      strain: 'C57BL/6J',
      modelingMethod: 'HFD 高脂饮食 + 小剂量 STZ 诱导',
      startDate: sevenDaysAgo,
      status: 'active',
      notes: '共 3 笼 12 只雄鼠；M-05 ~ M-10 待从今日电泳结果回写基因型。',
      cages: [
        {
          cageId: 'C1-A',
          label: 'C1-A（对照组 / 模型组）',
          location: 'SPF 动物房 · B区 3排 12号',
          group: 'Control / Model',
          checkIntervalDays: 3,
          nextCheckAt: today,
          checkPurpose: '垫料更换与进食饮水状态巡检',
          lastCheckedAt: addDaysToDateString(today, -3),
          checkHistory: [
            {
              checkedAt: `${addDaysToDateString(today, -3)}T09:30:00`,
              note: '饮水正常，垫料干燥，无打斗外伤'
            }
          ]
        },
        {
          cageId: 'C1-B',
          label: 'C1-B（模型组 / 待鉴定）',
          location: 'SPF 动物房 · B区 3排 13号',
          group: 'Model / Drug-10mg',
          checkIntervalDays: 2,
          nextCheckAt: yesterday,
          checkPurpose: 'STZ 注射后精神状态与垫料湿度复核',
          lastCheckedAt: addDaysToDateString(today, -3),
          checkHistory: [
            {
              checkedAt: `${addDaysToDateString(today, -3)}T10:15:00`,
              note: '精神尚可，需注意垫料吸水情况'
            }
          ]
        },
        {
          cageId: 'C1-C',
          label: 'C1-C（给药组 #2）',
          location: 'SPF 动物房 · B区 3排 14号',
          group: 'Drug-10mg',
          checkIntervalDays: 3,
          nextCheckAt: inTwoDays,
          checkPurpose: '常规体况巡检与耳标核对',
          lastCheckedAt: yesterday,
          checkHistory: [
            {
              checkedAt: `${yesterday}T14:20:00`,
              note: '活动灵敏，耳标清晰'
            }
          ]
        }
      ],
      animals: [
        { animalId: 'M-01', cageId: 'C1-A', earTag: '01', sex: 'M', group: 'Control', genotype: 'WT', status: 'alive', notes: '对照基准鼠' },
        { animalId: 'M-02', cageId: 'C1-A', earTag: '02', sex: 'M', group: 'Control', genotype: 'WT', status: 'alive', notes: '' },
        { animalId: 'M-03', cageId: 'C1-A', earTag: '03', sex: 'M', group: 'Model', genotype: 'Het', status: 'alive', notes: '' },
        { animalId: 'M-04', cageId: 'C1-A', earTag: '04', sex: 'M', group: 'Model', genotype: 'KO', status: 'alive', notes: '已取肝脏冻存样本' },
        { animalId: 'M-05', cageId: 'C1-B', earTag: '05', sex: 'M', group: 'Model', genotype: '待鉴定', status: 'alive', notes: 'PCR 泳道 2' },
        { animalId: 'M-06', cageId: 'C1-B', earTag: '06', sex: 'M', group: 'Model', genotype: '待鉴定', status: 'alive', notes: 'PCR 泳道 3' },
        { animalId: 'M-07', cageId: 'C1-B', earTag: '07', sex: 'M', group: 'Drug-10mg', genotype: '待鉴定', status: 'alive', notes: 'PCR 泳道 4' },
        { animalId: 'M-08', cageId: 'C1-B', earTag: '08', sex: 'M', group: 'Drug-10mg', genotype: '待鉴定', status: 'alive', notes: 'PCR 泳道 5' },
        { animalId: 'M-09', cageId: 'C1-C', earTag: '09', sex: 'M', group: 'Drug-10mg', genotype: '待鉴定', status: 'alive', notes: 'PCR 泳道 6' },
        { animalId: 'M-10', cageId: 'C1-C', earTag: '10', sex: 'M', group: 'Drug-10mg', genotype: '待鉴定', status: 'alive', notes: 'PCR 泳道 7' },
        { animalId: 'M-11', cageId: 'C1-C', earTag: '11', sex: 'M', group: 'Drug-10mg', genotype: 'Het', status: 'alive', notes: '' },
        { animalId: 'M-12', cageId: 'C1-C', earTag: '12', sex: 'M', group: 'Control', genotype: 'WT', status: 'alive', notes: '' }
      ]
    }
  ];

  const groupColors = {
    Control: '#3F6F58',
    Model: '#C27A2C',
    'Drug-10mg': '#3B6E8C'
  };

  const sampleSeedPairs = [
    ['A1', 'M-01', '肝脏', 'Control'],
    ['A2', 'M-01', '血清', 'Control'],
    ['A3', 'M-02', '肝脏', 'Control'],
    ['A4', 'M-02', '血清', 'Control'],
    ['A5', 'M-03', '肝脏', 'Model'],
    ['A6', 'M-03', '血清', 'Model'],
    ['A7', 'M-04', '肝脏', 'Model'],
    ['A8', 'M-04', '血清', 'Model'],
    ['A9', 'M-05', '肝脏', 'Model'],
    ['B1', 'M-05', '血清', 'Model'],
    ['B2', 'M-06', '肝脏', 'Model'],
    ['B3', 'M-06', '血清', 'Model'],
    ['B4', 'M-07', '肝脏', 'Drug-10mg'],
    ['B5', 'M-07', '血清', 'Drug-10mg'],
    ['B6', 'M-08', '肝脏', 'Drug-10mg'],
    ['B7', 'M-08', '血清', 'Drug-10mg']
  ];

  const boxSlots = {};
  sampleSeedPairs.forEach(([coord, animalId, tissueType, group], index) => {
    boxSlots[coord] = {
      sampleId: `smp-${String(index + 1).padStart(3, '0')}`,
      coord,
      label: `${animalId} ${tissueType}`,
      cohortId: 'cohort-c57-hfd',
      animalId,
      tissueType,
      harvestDate: fourDaysAgo,
      color: groupColors[group] || '#3F6F58',
      status: 'stored',
      notes: `${group} 冻存样本管`
    };
  });

  const biobank = [
    {
      boxId: 'box-minus80-01',
      name: 'C57 代谢队列样本盒 #01',
      freezerLocation: '2号 -80℃ · B层 3架',
      rows: 9,
      cols: 9,
      specLabel: '9×9',
      createdAt: fourDaysAgo,
      updatedAt: today,
      notes: '存放 C57BL/6J 肝脏与血清冻存管（1-8 号鼠）',
      slots: boxSlots
    }
  ];

  // Build 96-well qPCR plate (36 occupied wells, 12 checked)
  const plateWells = {};
  const rowConfigs = [
    { row: 'A', groupId: 'grp-ctrl', labelPrefix: 'Ctrl', animals: ['M-01', 'M-02'], slots: ['A1', 'A3'], checked: true },
    { row: 'B', groupId: 'grp-model', labelPrefix: 'Model', animals: ['M-03', 'M-04', 'M-05'], slots: ['A5', 'A7', 'A9'], checked: false },
    { row: 'C', groupId: 'grp-drug', labelPrefix: 'Drug10', animals: ['M-06', 'M-07', 'M-08'], slots: ['B2', 'B4', 'B6'], checked: false }
  ];

  rowConfigs.forEach((cfg) => {
    for (let col = 1; col <= 12; col += 1) {
      const coord = `${cfg.row}${col}`;
      const isNtc = col >= 11;
      const animalIdx = Math.floor((col - 1) / 4) % cfg.animals.length;
      const animalId = isNtc ? null : cfg.animals[animalIdx];
      const slotCoord = isNtc ? null : cfg.slots[animalIdx];
      const sampleId = slotCoord ? boxSlots[slotCoord]?.sampleId : null;
      const rep = ((col - 1) % 3) + 1;
      plateWells[coord] = {
        coord,
        label: isNtc ? `NTC-${col - 10}` : `${cfg.labelPrefix}-${animalId}#${rep}`,
        groupId: isNtc ? 'grp-ntc' : cfg.groupId,
        concentration: isNtc ? '0 ng/µL' : '50 ng/µL cDNA',
        sampleId,
        animalId,
        cohortId: isNtc ? null : 'cohort-c57-hfd',
        checked: cfg.checked,
        notes: isNtc ? '无模板阴性对照' : `关联冻存格 ${slotCoord}`
      };
    }
  });

  const assays = [
    {
      assayId: 'assay-qpcr-01',
      type: 'plate_96',
      name: 'IL-6 / TNF-α 肝脏 qPCR 96孔板',
      assaySubtype: 'qPCR',
      rows: 8,
      cols: 12,
      specLabel: '8×12',
      date: today,
      notes: 'SYBR Green 20 µL 体系；A 排 12 孔已加样完成，B/C 排待继续台面加样。',
      groups: [
        { groupId: 'grp-ctrl', name: 'Control', color: '#3F6F58' },
        { groupId: 'grp-model', name: 'Model', color: '#C27A2C' },
        { groupId: 'grp-drug', name: 'Drug-10mg', color: '#3B6E8C' },
        { groupId: 'grp-ntc', name: 'NTC 对照', color: '#78756E' }
      ],
      wells: plateWells,
      masterMix: {
        reactionVolumeUl: 20,
        overagePercent: 10,
        reagents: [
          { reagentId: 'r-sybr', name: '2× SYBR Green qPCR Mix', perReactionUl: 10, stockConc: '2×', finalConc: '1×' },
          { reagentId: 'r-fwd', name: 'IL-6 Forward Primer (10 µM)', perReactionUl: 0.8, stockConc: '10 µM', finalConc: '0.4 µM' },
          { reagentId: 'r-rev', name: 'IL-6 Reverse Primer (10 µM)', perReactionUl: 0.8, stockConc: '10 µM', finalConc: '0.4 µM' },
          { reagentId: 'r-h2o', name: 'Nuclease-free Water', perReactionUl: 6.4, stockConc: '-', finalConc: '补足至 18 µL/孔 (+2 µL cDNA)' }
        ]
      }
    },
    {
      assayId: 'assay-gel-01',
      type: 'dna_gel',
      name: 'Cre/LoxP 小鼠基因型鉴定 PCR 胶',
      date: today,
      gelPercent: 1.5,
      buffer: '1× TAE',
      voltage: 120,
      runMinutes: 35,
      ladderSpec: 'DL2000 DNA Marker',
      ladderBands: [2000, 1000, 750, 500, 250, 100],
      imageUrl: '',
      genotypeRules: [
        { genotype: 'WT', bandsBp: [420], color: '#3F6F58' },
        { genotype: 'Het', bandsBp: [420, 260], color: '#C27A2C' },
        { genotype: 'KO', bandsBp: [260], color: '#3B6E8C' }
      ],
      notes: 'WT 单带 420 bp，Het 双带 420+260 bp，KO 单带 260 bp；可点击下方按钮回写到 M-05 ~ M-10。',
      lanes: [
        { laneNumber: 1, label: 'DL2000 Ladder', isLadder: true, cohortId: null, animalId: null, expectedBandsBp: [2000, 1000, 750, 500, 250, 100], observedBandsBp: [2000, 1000, 750, 500, 250, 100], calledGenotype: '', syncedToAnimal: false, notes: '5 µL 上样' },
        { laneNumber: 2, label: 'M-05', isLadder: false, cohortId: 'cohort-c57-hfd', animalId: 'M-05', expectedBandsBp: [420], observedBandsBp: [420], calledGenotype: 'WT', syncedToAnimal: false, notes: '条带清晰' },
        { laneNumber: 3, label: 'M-06', isLadder: false, cohortId: 'cohort-c57-hfd', animalId: 'M-06', expectedBandsBp: [420, 260], observedBandsBp: [420, 260], calledGenotype: 'Het', syncedToAnimal: false, notes: '双带杂合' },
        { laneNumber: 4, label: 'M-07', isLadder: false, cohortId: 'cohort-c57-hfd', animalId: 'M-07', expectedBandsBp: [260], observedBandsBp: [260], calledGenotype: 'KO', syncedToAnimal: false, notes: '纯合敲除' },
        { laneNumber: 5, label: 'M-08', isLadder: false, cohortId: 'cohort-c57-hfd', animalId: 'M-08', expectedBandsBp: [420, 260], observedBandsBp: [420, 260], calledGenotype: 'Het', syncedToAnimal: false, notes: '' },
        { laneNumber: 6, label: 'M-09', isLadder: false, cohortId: 'cohort-c57-hfd', animalId: 'M-09', expectedBandsBp: [420], observedBandsBp: [420], calledGenotype: 'WT', syncedToAnimal: false, notes: '' },
        { laneNumber: 7, label: 'M-10', isLadder: false, cohortId: 'cohort-c57-hfd', animalId: 'M-10', expectedBandsBp: [260], observedBandsBp: [260], calledGenotype: 'KO', syncedToAnimal: false, notes: '' },
        { laneNumber: 8, label: 'NTC 阴性', isLadder: false, cohortId: null, animalId: null, expectedBandsBp: [], observedBandsBp: [], calledGenotype: '', syncedToAnimal: false, notes: '无条带，无污染' }
      ]
    }
  ];

  const templates = [
    {
      templateId: 'tpl-qpcr',
      name: '肝脏组织 RNA 提取与 qPCR 流程',
      category: '分子定量',
      description: '适用于 -80℃ 冻存肝脏组织抽提、逆转录及 96 孔 qPCR 上机。',
      steps: [
        { stepKey: 'rna-lysis', title: '冻存肝脏匀浆裂解与 TRIzol 抽提', offsetLabel: 'Day 0 · 09:00', offsetHours: 0, durationMinutes: 45, linkedTissueHints: ['肝脏'] },
        { stepKey: 'rt-cdna', title: 'RNA 定量与逆转录合成 cDNA', offsetLabel: '+2h', offsetHours: 2, durationMinutes: 40, linkedTissueHints: [] },
        { stepKey: 'qpcr-plate', title: '96孔板 Master Mix 配液与加样上机', offsetLabel: '+4h', offsetHours: 4, durationMinutes: 60, linkedTissueHints: [] }
      ]
    },
    {
      templateId: 'tpl-genotyping',
      name: '鼠尾裂解、PCR 扩增与凝胶电泳',
      category: '基因型鉴定',
      description: '适用于剪尾取样后的一步法裂解、PCR 反应与 1.5% 琼脂糖凝胶读胶。',
      steps: [
        { stepKey: 'tail-lysis', title: '鼠尾碱裂解 (95℃ 30min) 与中和', offsetLabel: 'Day 0 · 09:00', offsetHours: 0, durationMinutes: 35, linkedTissueHints: [] },
        { stepKey: 'pcr-run', title: 'Cre/LoxP PCR 反应配制与上机扩增', offsetLabel: '+1.5h', offsetHours: 1.5, durationMinutes: 90, linkedTissueHints: [] },
        { stepKey: 'gel-read', title: '1.5% 琼脂糖电泳及基因型回写动物表', offsetLabel: '+3.5h', offsetHours: 3.5, durationMinutes: 40, linkedTissueHints: [] }
      ]
    },
    {
      templateId: 'tpl-animal-cycle',
      name: '动物巡检、采血与终点取材入库',
      category: '动物实验',
      description: '跨天动物笼位巡检及终点多组织冻存盒入库标准节律。',
      steps: [
        { stepKey: 'inspect-1', title: 'SPF 动物房笼位常规体况巡检', offsetLabel: 'Day 0 · 09:00', offsetHours: 0, durationMinutes: 25, linkedTissueHints: [] },
        { stepKey: 'inspect-2', title: '给药后笼位垫料与精神状态复查', offsetLabel: '+24h (Day 1)', offsetHours: 24, durationMinutes: 25, linkedTissueHints: [] },
        { stepKey: 'harvest', title: '终点安乐死、血清分离与肝脏入 -80℃ 库', offsetLabel: '+72h (Day 3)', offsetHours: 72, durationMinutes: 75, linkedTissueHints: ['血清', '肝脏'] }
      ]
    }
  ];

  // Active step started 12 mins ago so countdown shows ~33 mins left
  const activeStepStartIso = new Date(now.getTime() - 12 * 60000).toISOString();

  const schedules = [
    {
      scheduleId: 'sched-active-01',
      title: 'C57 代谢队列本周实验排期',
      templateId: 'tpl-qpcr',
      startDate: yesterday,
      status: 'active',
      googleCalendarSyncStatus: 'unconfigured',
      steps: [
        {
          stepId: 'step-01',
          title: '核对动物耳标与补齐 PCR 反应体系',
          offsetLabel: 'Yesterday',
          scheduledDate: yesterday,
          scheduledTime: '15:00',
          durationMinutes: 30,
          status: 'completed',
          startedAt: `${yesterday}T15:00:00`,
          completedAt: `${yesterday}T15:28:00`,
          linkedCohortId: 'cohort-c57-hfd',
          linkedCageIds: ['C1-B'],
          linkedSamples: [],
          observations: [
            { id: 'obs-1', createdAt: `${yesterday}T15:25:00`, text: 'M-05 ~ M-10 鼠尾模板扩增完毕，待今日电泳读带。' }
          ]
        },
        {
          stepId: 'step-02',
          title: '冻存肝脏 TRIzol 匀浆与 96孔板加样',
          offsetLabel: 'Today · 进行中',
          scheduledDate: today,
          scheduledTime: '09:00',
          durationMinutes: 45,
          status: 'in_progress',
          startedAt: activeStepStartIso,
          completedAt: null,
          linkedCohortId: 'cohort-c57-hfd',
          linkedCageIds: ['C1-A', 'C1-B'],
          linkedSamples: [
            { boxId: 'box-minus80-01', coord: 'A1', label: 'M-01 肝脏' },
            { boxId: 'box-minus80-01', coord: 'A5', label: 'M-03 肝脏' },
            { boxId: 'box-minus80-01', coord: 'A7', label: 'M-04 肝脏' },
            { boxId: 'box-minus80-01', coord: 'B4', label: 'M-07 肝脏' }
          ],
          observations: [
            { id: 'obs-2', createdAt: new Date(now.getTime() - 5 * 60000).toISOString(), text: 'A 排对照组 12 孔加样已完成，枪头无残留气泡。' }
          ]
        },
        {
          stepId: 'step-03',
          title: '完成 Cre/LoxP 凝胶电泳并回写小鼠基因型',
          offsetLabel: 'Today · 14:00',
          scheduledDate: today,
          scheduledTime: '14:00',
          durationMinutes: 35,
          status: 'pending',
          startedAt: null,
          completedAt: null,
          linkedCohortId: 'cohort-c57-hfd',
          linkedCageIds: ['C1-B', 'C1-C'],
          linkedSamples: [
            { boxId: 'box-minus80-01', coord: 'A9', label: 'M-05 肝脏' },
            { boxId: 'box-minus80-01', coord: 'B2', label: 'M-06 肝脏' }
          ],
          observations: []
        },
        {
          stepId: 'step-04',
          title: 'C1-C 笼位巡检与血清 ELISA 预分装',
          offsetLabel: '+2d',
          scheduledDate: inTwoDays,
          scheduledTime: '10:00',
          durationMinutes: 40,
          status: 'pending',
          startedAt: null,
          completedAt: null,
          linkedCohortId: 'cohort-c57-hfd',
          linkedCageIds: ['C1-C'],
          linkedSamples: [
            { boxId: 'box-minus80-01', coord: 'A2', label: 'M-01 血清' },
            { boxId: 'box-minus80-01', coord: 'A6', label: 'M-03 血清' }
          ],
          observations: []
        },
        {
          stepId: 'step-05',
          title: '本周动物实验终点取材评估与空盒整理',
          offsetLabel: '+3d',
          scheduledDate: inThreeDays,
          scheduledTime: '15:30',
          durationMinutes: 60,
          status: 'pending',
          startedAt: null,
          completedAt: null,
          linkedCohortId: 'cohort-c57-hfd',
          linkedCageIds: ['C1-A', 'C1-B', 'C1-C'],
          linkedSamples: [],
          observations: []
        }
      ]
    }
  ];

  const recipes = [
    {
      recipeId: 'rec-tae-1x',
      name: '1× TAE 核酸电泳缓冲液（由 50× 稀释）',
      category: '电泳缓冲液',
      baseVolumeMl: 1000,
      ph: '8.3',
      storage: '室温避光保存，可稳定 1 个月',
      benchTip: '制胶与电泳槽内必须使用同一批次的 1× TAE；跑胶超过 3 次条带变糊时应立即更换新液，避免电压发热导致小片段弥散。',
      components: [
        { name: '50× TAE 浓缩母液', amount: 20, unit: 'mL', concentrationNote: '终浓度 1× (40 mM Tris-乙酸, 1 mM EDTA)' },
        { name: '去离子水 / ddH₂O', amount: 980, unit: 'mL', concentrationNote: '定容至总体积' }
      ]
    },
    {
      recipeId: 'rec-pbs-10x',
      name: '10× PBS 磷酸盐缓冲液',
      category: '基础缓冲液',
      baseVolumeMl: 1000,
      ph: '7.4 (1× 稀释后)',
      storage: '高压灭菌后室温保存 6 个月',
      benchTip: '10× 母液配制时直接定容到 1000 mL，不要在 10× 状态下用强酸强碱强行调 pH 到 7.4，稀释到 1× 时 pH 会自然接近 7.4（若偏高再微调）。',
      components: [
        { name: 'NaCl', amount: 80, unit: 'g', concentrationNote: '1× 终浓度 137 mM' },
        { name: 'KCl', amount: 2, unit: 'g', concentrationNote: '1× 终浓度 2.7 mM' },
        { name: 'Na₂HPO₄ · 12H₂O', amount: 35.8, unit: 'g', concentrationNote: '1× 终浓度 10 mM（若用无水物改称 14.4 g）' },
        { name: 'KH₂PO₄', amount: 2.4, unit: 'g', concentrationNote: '1× 终浓度 1.8 mM' },
        { name: 'ddH₂O', amount: 1000, unit: 'mL', concentrationNote: '先加 800 mL 溶解后再定容至 1000 mL' }
      ]
    },
    {
      recipeId: 'rec-ripa',
      name: 'RIPA 组织蛋白裂解工作液（即用型）',
      category: '蛋白抽提',
      baseVolumeMl: 10,
      ph: '7.4',
      storage: '现用现配，全程冰上操作',
      benchTip: 'PMSF 在水溶液中半衰期只有 ~30 分钟，务必在即将裂解组织前 5 分钟再加入 RIPA 中并充分涡旋；严禁提前加好后室温放置。',
      components: [
        { name: 'RIPA 强裂解基础液', amount: 9.8, unit: 'mL', concentrationNote: '预冷至 4℃' },
        { name: '100× 蛋白酶/磷酸酶抑制剂混合物', amount: 100, unit: 'µL', concentrationNote: '终浓度 1×' },
        { name: '100 mM PMSF 储备液', amount: 100, unit: 'µL', concentrationNote: '终浓度 1 mM（最后加入）' }
      ]
    }
  ];

  // Snapshot for audit-02: box before B6 & B7 were added
  const boxSnapshotBeforeB6B7 = JSON.parse(JSON.stringify(biobank[0]));
  delete boxSnapshotBeforeB6B7.slots.B6;
  delete boxSnapshotBeforeB6B7.slots.B7;

  // Snapshot for audit-01: cohort before C1-A check history & M-04 note update
  const cohortSnapshotBeforeUpdate = JSON.parse(JSON.stringify(cohorts[0]));
  cohortSnapshotBeforeUpdate.animals = cohortSnapshotBeforeUpdate.animals.map((a) =>
    a.animalId === 'M-04' ? { ...a, notes: '待取材' } : a
  );

  const audit_logs = [
    {
      logId: 'audit-02',
      timestamp: new Date(now.getTime() - 35 * 60000).toISOString(),
      actor: 'MCP Desktop AI (Claude)',
      toolName: 'batch_store_samples',
      targetPath: 'biobank/box-minus80-01.json',
      entityType: 'biobank',
      entityId: 'box-minus80-01',
      summary: '将 M-08 的肝脏与血清样本批量写入 box-minus80-01 的 B6、B7 槽位',
      afterSummary: '新增 2 个冻存样本格：B6 (M-08 肝脏)、B7 (M-08 血清)',
      beforeSnapshot: boxSnapshotBeforeB6B7,
      rolledBack: false,
      rolledBackAt: null
    },
    {
      logId: 'audit-01',
      timestamp: new Date(now.getTime() - 2 * 3600000).toISOString(),
      actor: 'MCP Desktop AI (Claude)',
      toolName: 'upsert_cohort',
      targetPath: 'cohorts/cohort-c57-hfd.json',
      entityType: 'cohorts',
      entityId: 'cohort-c57-hfd',
      summary: '更新动物批次 cohort-c57-hfd 中 M-04 的样本备注',
      afterSummary: 'M-04 notes 从 "待取材" 更新为 "已取肝脏冻存样本"',
      beforeSnapshot: cohortSnapshotBeforeUpdate,
      rolledBack: false,
      rolledBackAt: null
    }
  ];

  return {
    cohorts,
    biobank,
    assays,
    templates,
    schedules,
    recipes,
    audit_logs
  };
}
