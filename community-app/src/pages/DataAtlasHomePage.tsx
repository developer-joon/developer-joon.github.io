import { dataAtlasServices } from '../dataAtlas/services'

export function DataAtlasHomePage() {
  return (
    <main className="data-atlas-main">
      <section className="data-atlas-intro community-wrap" aria-labelledby="data-atlas-title">
        <p className="data-atlas-eyebrow">DATA ATLAS · PUBLIC DATA DESK</p>
        <div className="data-atlas-intro__layout">
          <h1 id="data-atlas-title">공공 데이터 편집실</h1>
          <p>
            공식·공공 데이터를 검색하고 비교하기 쉽게 정리합니다. 원자료를 단순히 모으는 데 그치지 않고,
            출처 날짜·범위·상태·한계가 함께 보이도록 편집합니다.
          </p>
        </div>
      </section>

      <section className="data-atlas-catalog community-wrap" aria-labelledby="data-atlas-catalog-title">
        <div className="data-atlas-catalog__heading">
          <p>CATALOG 01—05</p>
          <h2 id="data-atlas-catalog-title">데이터 서비스</h2>
        </div>
        <ul className="data-atlas-service-list" aria-label="데이터 서비스">
          {dataAtlasServices.map((service, index) => (
            <li key={service.id}>
              <article className={`data-atlas-service data-atlas-service--${service.status}`}>
                <div className="data-atlas-service__meta">
                  <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                  <span>{service.status === 'available' ? '이용 가능' : '준비 중'}</span>
                </div>
                <h3>{service.label}</h3>
                <p>{service.description}</p>
                {service.status === 'available' ? (
                  <a className="data-atlas-service__link" href={service.href}>
                    {service.linkLabel}<span aria-hidden="true"> →</span>
                  </a>
                ) : (
                  <p className="data-atlas-service__pending">준비 중</p>
                )}
              </article>
            </li>
          ))}
        </ul>
      </section>
    </main>
  )
}
