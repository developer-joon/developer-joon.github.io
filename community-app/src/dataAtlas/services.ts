export type AvailableDataAtlasService = {
  id: string
  label: string
  description: string
  status: 'available'
  href: string
  linkLabel: string
}

export type ComingSoonDataAtlasService = {
  id: string
  label: string
  description: string
  status: 'coming-soon'
  href?: never
  linkLabel?: never
}

export type DataAtlasService = AvailableDataAtlasService | ComingSoonDataAtlasService

export const dataAtlasServices = [
  {
    id: 'company-benefits',
    label: '기업·복지',
    description: '현재 공개된 기업 복지 정보와 근거를 살펴볼 수 있습니다. 향후 기업 채용 정보와 연결할 수 있도록 확장할 예정입니다.',
    status: 'available',
    href: '/benefits/',
    linkLabel: '기업·복지 살펴보기',
  },
  {
    id: 'apartment-fees',
    label: '아파트 관리비',
    description: '공개 관리비 자료의 범위와 기준을 확인하며 비교할 수 있도록 준비하고 있습니다.',
    status: 'coming-soon',
  },
  {
    id: 'technical-qualifications',
    label: '국가기술자격',
    description: '공식 공개 자료로 국가기술자격 513개 종목과 2026년 전체 시험일정 74건을 검색할 수 있습니다. 일정은 개별 종목에 연결되지 않습니다.',
    status: 'available',
    href: '/data/certifications/',
    linkLabel: '국가기술자격 살펴보기',
  },
  {
    id: 'hospital-uninsured-care',
    label: '병원 비급여',
    description: '공개된 비급여 항목의 조건과 기준을 함께 비교할 수 있도록 준비하고 있습니다.',
    status: 'coming-soon',
  },
  {
    id: 'small-business-support',
    label: '중소기업·소상공인 지원사업',
    description: '공고별 대상과 신청 조건을 놓치지 않고 탐색할 수 있도록 준비하고 있습니다.',
    status: 'coming-soon',
  },
] as const satisfies readonly DataAtlasService[]
