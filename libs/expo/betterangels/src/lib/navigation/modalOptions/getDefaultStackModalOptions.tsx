import { Colors } from '@monorepo/expo/shared/static';
import type { TModalPresentationType } from '../../providers';
import { HeaderLeftButton } from '../HeaderLeftButton';
import { defaultModalNavOpts } from './config';
import { getModalCloseBtn } from './getModalCloseBtn';

type TProps = {
  title?: string;
  presentation?: TModalPresentationType;
  hideHeader?: boolean;
  hideClose?: boolean;
  onClose?: null | (() => void);
};

export function getDefaultStackModalOptions(props?: TProps) {
  const { presentation, hideHeader, hideClose, title, onClose } = props || {};

  if (hideHeader) {
    return {
      presentation,
      headerShown: false,
    };
  }

  // keep the title bar but drop the "x" when hideClose is set
  const closeBtn =
    onClose && !hideClose ? () => getModalCloseBtn({ onClose }) : undefined;

  if (presentation === 'modal') {
    return {
      ...defaultModalNavOpts.modal,
      presentation,
      title: title || '',
      headerRight: closeBtn,
    };
  }

  if (presentation === 'fullScreenModal') {
    return {
      ...defaultModalNavOpts.fullScreenModal,
      presentation,
      title: title || '',
      headerRight: closeBtn,
    };
  }

  return {
    ...defaultModalNavOpts.card,
    presentation,
    title: title || '',
    headerLeft: () => <HeaderLeftButton title="Close" color={Colors.WHITE} />,
  };
}
