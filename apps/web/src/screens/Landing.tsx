'use client';

import MarketingLayout from '@components/Landing/MarketingLayout';
import HeroSplit, { ProductMockup } from '@components/Kha/HeroSplit';
import ChannelStrip    from '@components/Kha/ChannelStrip';
import HowItWorks      from '@components/Kha/HowItWorks';
import FeatureShowcase from '@components/Kha/FeatureShowcase';
import { GoogleData, WhatItDoes } from '@components/Kha/GoogleData';
import UseCases        from '@components/Kha/UseCases';
import FaqSplit        from '@components/Kha/FaqSplit';
import CtaBand         from '@components/Kha/CtaBand';

export default function Landing() {
    return (
        <MarketingLayout
            title="MayaOS"
            description="MayaOS is the AI marketing workspace to plan, create, publish and measure your social media across 10+ networks."
        >
            <HeroSplit />
            <ChannelStrip />
            <ProductMockup />
            <WhatItDoes />
            <HowItWorks />
            <FeatureShowcase />
            <UseCases />
            <GoogleData />
            <FaqSplit />
            <CtaBand />
        </MarketingLayout>
    );
}
