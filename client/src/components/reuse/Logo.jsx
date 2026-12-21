import React from 'react';
import { BRAND, BRAND_FIRST, BRAND_SECOND, AVERY_LOGO } from './brand';



const Logo = ({fs, imgWt, tcol, spanCol}) => {
  return (
    <div style={{display: 'flex', gap: '0.3rem', alignItems: 'center', justifyContent: 'center'}}>
        <h1 style={{fontSize: fs, color: tcol}}>{BRAND_FIRST}<span style={{backgroundColor: 'var(--brand-accent-soft)', color: spanCol, padding: '0 0.5rem', borderRadius: '5px', fontStyle: 'italic'}}>{BRAND_SECOND}</span></h1>
        {BRAND === 'WeighWiz' ? <img width={imgWt} src={require('../asset/images/wizwand.png')} alt="wand"/> : <img width={imgWt} src={AVERY_LOGO} alt="Avery logo" style={{borderRadius:'6px'}}/>}
    </div>
  )
}

export default Logo;